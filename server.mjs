import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { Pool } from 'pg';
import {
    randomBytes,
    scryptSync,
    timingSafeEqual,
    createHash,
} from 'node:crypto';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

const PORT = Number(process.env.PORT || 8081);
const DATA_DIR = process.env.DATA_DIR || './data';
const externalDatabase = Boolean(process.env.DATABASE_URL);

// -----------------------------------------------------------------------------
// Database setup
// -----------------------------------------------------------------------------

let db = externalDatabase
    ? new Pool({ connectionString: process.env.DATABASE_URL })
    : new PGlite(DATA_DIR);

try {
    await db.query('SELECT 1');
} catch (error) {
    if (externalDatabase) throw error;

    console.error(`Could not open the local PGlite database at ${DATA_DIR}.`);
    console.error('The original database has been left in place. Trying a separate recovery database.');

    try {
        await db.close();
    } catch {}

    const recoveryBase = process.env.RECOVERY_DATA_DIR || `${DATA_DIR}-recovery`;
    const recoveryParent = dirname(recoveryBase);
    const recoveryPrefix = `${basename(recoveryBase)}-`;

    const priorRecoveryDirs = (await readdir(recoveryParent, { withFileTypes: true }))
        .filter(entry => entry.isDirectory() && entry.name.startsWith(recoveryPrefix))
        .map(entry => join(recoveryParent, entry.name))
        .sort()
        .reverse();

    let recovered = false;

    for (const recoveryDir of [...priorRecoveryDirs, recoveryBase]) {
        db = new PGlite(recoveryDir);

        try {
            await db.query('SELECT 1');
            for (const tableName of ['staff', 'sessions', 'groups', 'children']) {
                const relation = (await db.query(
                    'SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relname=$2 AND c.relkind=$3',
                    ['public', tableName, 'r']
                )).rows[0];
                if (!relation) throw new Error(`Missing required table: ${tableName}`);
            }
            recovered = true;
            console.error(`Using recovery database at ${recoveryDir}.`);
            break;
        } catch (recoveryError) {
            console.error(`Recovery database at ${recoveryDir} is unusable; leaving it in place.`);

            try {
                await db.close();
            } catch {}
        }
    }

    if (!recovered) {
        const recoveryDir = `${recoveryBase}-${Date.now()}-${randomBytes(3).toString('hex')}`;
        console.error(`Starting with a new empty database at ${recoveryDir}.`);
        db = new PGlite(recoveryDir);
        await db.query('SELECT 1');
    }
}

const schema = await readFile(new URL('schema.sql', import.meta.url), 'utf8');
for (const statement of schema.split(';')) {
    const sql = statement.trim();
    if (!sql) continue;

    await db.query(sql).catch(error => {
        if (['42710', '42P07', '42P01'].includes(error.code)) return;
        throw error;
    });
}

const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
const first = async (sql, args = []) => (await rows(sql, args))[0];

const groupConstraint = await first(
    'SELECT 1 FROM pg_constraint WHERE conname=$1 AND conrelid=$2::regclass',
    ['children_group_id_fkey', 'children']
);

if (!groupConstraint) {
    await rows(
        'ALTER TABLE children ADD CONSTRAINT children_group_id_fkey FOREIGN KEY(group_id) REFERENCES groups(id)' 
    );
}

// -----------------------------------------------------------------------------
// Validation and authentication helpers
// -----------------------------------------------------------------------------

const hash = value => createHash('sha256').update(value).digest('hex');

function passwordHash(password, salt = randomBytes(16).toString('hex')) {
    return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

function verifyPassword(password, storedDigest) {
    if (typeof password !== 'string' || password.length > 128) return false;

    const [salt, storedHash] = storedDigest?.split(':') || [];
    if (!salt || !storedHash) return false;

    const calculatedHash = scryptSync(password, salt, 64).toString('hex');
    const storedBuffer = Buffer.from(storedHash, 'hex');
    const calculatedBuffer = Buffer.from(calculatedHash, 'hex');

    return storedBuffer.length === calculatedBuffer.length
        && timingSafeEqual(storedBuffer, calculatedBuffer);
}

function requireValue(test, message, status = 400) {
    if (!test) throw Object.assign(new Error(message), { status });
}

function field(value, label) {
    requireValue(
        typeof value === 'string' && value.trim().length > 0 && value.length <= 200,
        `Check ${label}.`
    );
    return value.trim();
}

function emailAddress(value) {
    const email = field(value, 'email').toLowerCase();
    requireValue(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 'Invalid email.');
    return email;
}

async function loadAdminPassword() {
    if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;

    const passwordFile = new URL('.admin-password', import.meta.url);

    try {
        return (await readFile(passwordFile, 'utf8')).trim();
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;

        const password = randomBytes(12).toString('base64url');
        await writeFile(passwordFile, `${password}\n`, { mode: 0o600 });
        return password;
    }
}

const adminPassword = await loadAdminPassword();
requireValue(adminPassword.length >= 8, 'Administrator password must contain eight characters.');

await rows(
    "INSERT INTO staff(name,email,digest,role) VALUES ('Administrator','admin@sprout.local',$1,'ADMIN') ON CONFLICT(email) DO UPDATE SET digest=EXCLUDED.digest,role='ADMIN'",
    [passwordHash(adminPassword)]
);

// -----------------------------------------------------------------------------
// Express app setup
// -----------------------------------------------------------------------------

const app = express();
app.enable('case sensitive routing');
app.use(express.json({ limit: '16kb' }));

app.use(async (req, res, next) => {
    const token = (req.headers.cookie || '')
        .match(/(?:^|;\s*)sid=([a-f0-9]{64})(?:;|$)/)?.[1];

    if (token) {
        req.user = await first(
            'SELECT u.id,u.name AS "fullName",u.role FROM staff u JOIN sessions s ON s.staff_id=u.id WHERE s.token=$1 AND s.expires>now()',
            [hash(token)]
        );
    }

    req.token = token;
    res.set('Cache-Control', 'no-store');
    next();
});

// -----------------------------------------------------------------------------
// Authentication routes
// -----------------------------------------------------------------------------

app.post('/api/register', async (req, res) => {
    const { fullName, email, password, accountType } = req.body;

    requireValue(
        typeof password === 'string' && password.length >= 8 && password.length <= 128,
        'Use 8–128 characters for the password.'
    );

    const role = accountType === 'PARENT' ? 'PARENT' : 'EDUCATOR';
    const guardianEmail = emailAddress(email);

    const account = await first(
        'INSERT INTO staff(name,email,digest,role) VALUES($1,$2,$3,$4) RETURNING id',
        [field(fullName, 'name'), guardianEmail, passwordHash(password), role]
    );

    if (role === 'PARENT') {
        await rows(`
            INSERT INTO parent_children(parent_id, child_id)
            SELECT $1,id FROM children WHERE lower(email)=lower($2)
            ON CONFLICT DO NOTHING
        `, [account.id, guardianEmail]);
    }

    res.status(201).json({ ok: true });
});

app.post('/api/login', async (req, res) => {
    const user = await first(
        'SELECT * FROM staff WHERE email=$1',
        [emailAddress(req.body.email)]
    );

    requireValue(
        user && verifyPassword(req.body.password, user.digest),
        'Invalid email or password.',
        401
    );

    if (user.role === 'PARENT') {
        await rows(`
            INSERT INTO parent_children(parent_id, child_id)
            SELECT $1,id FROM children WHERE lower(email)=lower($2)
            ON CONFLICT DO NOTHING
        `, [user.id, user.email]);
    }

    const token = randomBytes(32).toString('hex');
    await rows(
        "INSERT INTO sessions VALUES($1,$2,now()+interval '8 hours')",
        [hash(token), user.id]
    );

    res.cookie('sid', token, {
        httpOnly: true,
        sameSite: 'strict',
        maxAge: 28800000,
    }).json({ ok: true });
});

app.post('/api/logout', async (req, res) => {
    await rows('DELETE FROM sessions WHERE token=$1', [hash(req.token)]);
    res.clearCookie('sid').json({ ok: true });
});

// -----------------------------------------------------------------------------
// Page access control
// -----------------------------------------------------------------------------

const pages = new Set([
    '/AbouttheAuthor.html',
    '/Accounts&Roles.html',
    '/AddChild.html',
    '/Childdetail.com.html',
    '/Edit.html',
    '/Groups.html',
    '/Register.html',
    '/Registry.html',
    '/Signin.html',
    '/Statistics.html',
    '/deletechild.html',
    '/Parent.html',
]);

const publicAssets = new Set([
    '/Signin.html',
    '/Register.html',
    '/Teddy.png',
    '/study-mascot.svg',
    '/script.js',
    '/bootstrap.css',
    '/theme.css',
    '/study-cartoon.jpeg',
    '/rabbit-work.jpeg',
]);

const adminPages = new Set([
    '/AddChild.html',
    '/Edit.html',
    '/deletechild.html',
    '/Accounts&Roles.html',
]);

app.get('/', (req, res) => {
    if (!req.user) return res.redirect('/Signin.html');
    if (req.user.role === 'PARENT') return res.redirect('/Parent.html');
    res.redirect('/Registry.html');
});

app.use((req, res, next) => {
    const isApi = req.path.startsWith('/api/');
    const path = decodeURIComponent(req.path);

    if (!isApi && !pages.has(path) && !publicAssets.has(path)) {
        return res.sendStatus(404);
    }

    if (!isApi && publicAssets.has(path)) return next();

    if (!req.user) {
        return isApi
            ? res.status(401).json({ message: 'Sign in first.' })
            : res.redirect('/Signin.html');
    }

    if (req.user.role === 'PARENT' && path !== '/Parent.html' && !req.path.startsWith('/api/parent/')) {
        return isApi
            ? res.status(403).json({ message: 'Parent access only.' })
            : res.redirect('/Parent.html');
    }

    const needsAdmin = adminPages.has(path)
        || req.path.startsWith('/api/admin/');

    if (needsAdmin && req.user.role !== 'ADMIN') {
        return isApi
            ? res.status(403).json({ message: 'Administrator access required.' })
            : res.status(403).send('Administrator access required.');
    }

    next();
});

// -----------------------------------------------------------------------------
// Registry API
// -----------------------------------------------------------------------------

app.get('/api/state', async (req, res) => {
    const children = await rows(`
        SELECT id,
               name AS "fullName",
               birthdate::text AS birthdate,
               group_id AS "groupId",
               status,
               guardian AS "guardianName",
               email AS "guardianEmail"
        FROM children
        ORDER BY id
    `);

    const stats = await first(`
        SELECT
            (SELECT count(*)::int FROM staff) AS users,
            round(avg(CURRENT_DATE - waiting_since)
                  FILTER (WHERE status='Waitlisted'), 1) AS days
        FROM children
    `);

    const users = req.user.role === 'ADMIN'
        ? await rows('SELECT id,name AS "fullName",role FROM staff ORDER BY id')
        : [];

    res.json({ user: req.user, children, users, stats });
});

app.get('/api/parent/state', async (req, res) => {
    requireValue(req.user.role === 'PARENT', 'Parent access required.', 403);

    const children = await rows(`
        SELECT c.id,c.name AS "fullName",c.birthdate::text AS birthdate,
               c.group_id AS "groupId",c.status,
               c.guardian AS "guardianName",c.email AS "guardianEmail",
               (SELECT a.status FROM attendance a
                WHERE a.child_id=c.id AND a.attendance_date=CURRENT_DATE) AS attendance
        FROM parent_children pc
        JOIN children c ON c.id=pc.child_id
        WHERE pc.parent_id=$1
        ORDER BY c.name
    `, [req.user.id]);

    for (const child of children) {
        await rows(`
            INSERT INTO invoices(child_id,invoice_month,amount,status)
            VALUES($1,to_char(CURRENT_DATE,'YYYY-MM'),300,$2)
            ON CONFLICT(child_id,invoice_month) DO NOTHING
        `, [child.id, child.status === 'Enrolled' ? 'Paid' : 'Due']);
    }

    const invoices = await rows(`
        SELECT i.child_id AS "childId",i.invoice_month AS "month",
               i.amount::float AS amount,i.status
        FROM invoices i
        JOIN parent_children pc ON pc.child_id=i.child_id
        WHERE pc.parent_id=$1
        ORDER BY i.invoice_month DESC,i.child_id
    `, [req.user.id]);

    const schedule = {
        '1': [
            ['07:30', 'Arrival & Free Play'], ['08:30', 'Breakfast'],
            ['09:00', 'Music & Rhythm'], ['10:00', 'Creative Arts'],
            ['12:00', 'Lunch'], ['15:30', 'Afternoon Snack'], ['18:00–19:00', 'Parent Pick-up']
        ],
        '2': [
            ['07:30', 'Arrival & Free Play'], ['08:30', 'Breakfast'],
            ['09:00', 'Music & Movement'], ['10:00', 'Sensory & Creative Play'],
            ['12:00', 'Lunch'], ['13:00', 'Nap Time'], ['15:30', 'Afternoon Snack'], ['18:00–19:00', 'Parent Pick-up']
        ]
    };

    res.json({ user: req.user, children, invoices, schedule });
});

function childFields(body) {
    const { birthdate, groupId, status } = body;

    requireValue(
        /^\d{4}-\d{2}-\d{2}$/.test(birthdate)
            && birthdate <= new Date().toISOString().slice(0, 10),
        'Invalid birth date.'
    );

    requireValue(
        ['1', '2'].includes(groupId)
            && ['Waitlisted', 'Enrolled'].includes(status),
        'Invalid group or status.'
    );

    return [
        field(body.fullName, 'name'),
        birthdate,
        groupId,
        status,
        field(body.guardianName, 'guardian'),
        emailAddress(body.guardianEmail),
    ];
}

app.post('/api/admin/children', async (req, res) => {
    const fields = childFields(req.body);
    const child = await first(
        'INSERT INTO children(name,birthdate,group_id,status,guardian,email) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
        fields
    );

    await syncParentChild(child.id, fields[5]);
    await syncInvoice(child.id, fields[3]);
    res.status(201).json(child);
});

app.put('/api/admin/children/:id', async (req, res) => {
    const fields = childFields(req.body);
    const result = await first(`
        UPDATE children
        SET name=$1,
            birthdate=$2,
            group_id=$3,
            status=$4,
            guardian=$5,
            email=$6,
            waiting_since=CASE WHEN status<>$4 THEN CURRENT_DATE ELSE waiting_since END
        WHERE id=$7
        RETURNING id
    `, [...fields, req.params.id]);

    requireValue(result, 'Child not found.', 404);
    await syncParentChild(result.id, fields[5]);
    await syncInvoice(result.id, fields[3]);
    res.json(result);
});

app.delete('/api/admin/children/:id', async (req, res) => {
    const result = await first(
        'DELETE FROM children WHERE id=$1 RETURNING id',
        [req.params.id]
    );

    requireValue(result, 'Child not found.', 404);
    res.json({ ok: true });
});

app.put('/api/admin/staff/:id', async (req, res) => {
    requireValue(
        Number(req.params.id) !== req.user.id,
        'Your own role cannot be changed.'
    );

    requireValue(['ADMIN', 'EDUCATOR'].includes(req.body.role), 'Unknown role.');

    const result = await first(
        'UPDATE staff SET role=$1 WHERE id=$2 RETURNING id',
        [req.body.role, req.params.id]
    );

    requireValue(result, 'User not found.', 404);
    res.json({ ok: true });
});

// -----------------------------------------------------------------------------
// Static files and server shutdown
// -----------------------------------------------------------------------------

app.get('/bootstrap.css', (req, res) => {
    res.sendFile(
        'node_modules/bootstrap/dist/css/bootstrap.min.css',
        { root: process.cwd() }
    );
});

app.use(express.static('public'));
app.use((req, res) => {
    res.status(404).send('Page not found. Return to the registry.');
});

app.use((err, req, res, next) => {
    const status = err.code === '23505'
        ? 409
        : String(err.code).startsWith('22')
            ? 400
            : err.status || 500;

    const message = err.code === '23505'
        ? 'Email already registered.'
        : String(err.code).startsWith('22')
            ? 'Check the date or numeric value.'
            : status < 500
                ? err.message
                : 'Database unavailable. Please try again.';

    res.status(status).json({ message });
});

const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on port ${PORT}`);
    console.log('Admin login: admin@sprout.local');
    console.log('Admin password:', adminPassword);
});

let shuttingDown = false;

async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;

    await new Promise(resolve => server.close(resolve));

    if (externalDatabase) await db.end();
    else await db.close();
}

process.on('SIGINT', () => {
    shutdown().catch(error => {
        console.error('Database shutdown failed.', error);
        process.exitCode = 1;
    });
});

process.on('SIGTERM', () => {
    shutdown().catch(error => {
        console.error('Database shutdown failed.', error);
        process.exitCode = 1;
    });
});

async function syncParentChild(childId, guardianEmail) {
    await rows('DELETE FROM parent_children WHERE child_id=$1', [childId]);
    await rows(`
        INSERT INTO parent_children(parent_id,child_id)
        SELECT id,$1 FROM staff
        WHERE role='PARENT' AND lower(email)=lower($2)
        ON CONFLICT DO NOTHING
    `, [childId, guardianEmail]);
}

async function syncInvoice(childId, status) {
    await rows(`
        INSERT INTO invoices(child_id,invoice_month,amount,status)
        VALUES($1,to_char(CURRENT_DATE,'YYYY-MM'),300,$2)
        ON CONFLICT(child_id,invoice_month)
        DO UPDATE SET status=EXCLUDED.status
    `, [childId, status === 'Enrolled' ? 'Paid' : 'Due']);
}

// Clean dangling PGlite composite types before schema migrations so missing tables can be recreated safely.
if (!externalDatabase) {
    for (const tableName of ['staff', 'sessions', 'groups', 'children', 'parent_children', 'invoices', 'attendance']) {
        const relation = (await db.query(
            'SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relname=$2 AND c.relkind=$3',
            ['public', tableName, 'r']
        )).rows[0];

        if (!relation) {
            await db.query(`DROP TYPE IF EXISTS "${tableName}" CASCADE`).catch(() => {});
        }
    }
}

