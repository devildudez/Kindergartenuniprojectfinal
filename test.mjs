import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
const dir=await mkdtemp(join(tmpdir(),'sprout-test-'));
const password=randomBytes(16).toString('hex');
const port=process.env.TEST_PORT||18173;
const base='http://127.0.0.1:'+port;
let server;
async function boot(){
    server=spawn(process.execPath,['server.mjs'],{env:{...process.env,DATABASE_URL:'',DATA_DIR:dir,PORT:port,ADMIN_PASSWORD:password},stdio:['ignore','pipe','inherit']});
    await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('Server exited')})]);
}
async function stop(){
    if(server.exitCode!==null || server.signalCode) return;
    const exited=once(server,'exit');server.kill();await exited;
}
async function call(path,method='GET',body,cookie=''){
    return fetch(base+path,{method,headers:{'Content-Type':'application/json',cookie},body:JSON.stringify(body),redirect:'manual'});
}
async function login(email){
    const r=await call('/api/login','POST',{email,password});
    assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0];
}
try{
    await boot();
    assert.equal((await call('/Registry.html')).status,302);
    assert.equal((await call('/api/state')).status,401);
    const admin=await login('admin@sprout.local');
    const account={email:'teacher@example.org',fullName:'Test educator',password};
    assert.equal((await call('/api/register','POST',account)).status,201);
    assert.equal((await call('/api/register','POST',account)).status,409);
    const teacher=await login(account.email);
    assert.equal((await call('/api/admin/children','POST',{},teacher)).status,403);
    const child={fullName:'A Test',groupId:'1',birthdate:'2020-03-04',status:'Waitlisted',guardianName:'B Test',guardianEmail:'guardian@example.org'};
    const path='/api/admin/children';
    assert.equal((await call(path,'POST',{...child,birthdate:'2020-02-31'},admin)).status,400);
    const created=await call(path,'POST',child,admin);assert.equal(created.status,201);
    const {id}=await created.json();

    const parentAccount={email:child.guardianEmail,fullName:'Test parent',password,accountType:'PARENT'};
    assert.equal((await call('/api/register','POST',parentAccount)).status,201);
    const parent=await login(parentAccount.email);
    const parentState=await (await call('/api/parent/state','GET',undefined,parent)).json();
    assert.equal(parentState.children.length,1);
    assert.equal(parentState.children[0].fullName,child.fullName);
    assert.equal(parentState.invoices.length,1);

    await stop();await boot();
    const state=await (await call('/api/state','GET',undefined,teacher)).json();
    assert.equal(state.children[0].fullName,child.fullName);assert.equal(state.stats.users,3);assert.equal(Number(state.stats.days),0);assert.equal(state.users.length,0);
    assert.equal((await call(path+'/'+id,'PUT',{...child,status:'Enrolled'},admin)).status,200);
    const enrolledParentState=await (await call('/api/parent/state','GET',undefined,parent)).json();
    assert.equal(enrolledParentState.invoices[0].status,'Paid');
    assert.equal((await call('/api/admin/staff/'+state.user.id,'PUT',{role:'ADMIN'},admin)).status,200);
    assert.equal((await call(path+'/'+id,'DELETE',undefined,teacher)).status,200);
    assert.equal((await call(path+'/'+id,'DELETE',undefined,teacher)).status,404);
    assert.equal((await call('/api/logout','POST',{},teacher)).status,200);
    assert.equal((await call('/api/state','GET',undefined,teacher)).status,401);
    console.log('Passed: authentication, roles, validation, CRUD, statistics, restart and logout.');
}finally{
    await stop();await rm(dir,{recursive:true,force:true,maxRetries:3});
}
