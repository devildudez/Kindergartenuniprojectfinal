const GROUPS = {"1": "Acorns", "2": "Sunflowers"}

let state;
async function api(url, method="GET", data){
    const response = await fetch(url, {method, headers:{"Content-Type":"application/json"}, body:JSON.stringify(data)});
    const result = await response.json();
    if(!response.ok) throw new Error(result.message || "Request failed.");
    return result;
}
window.addEventListener("unhandledrejection", event => {
    showMessage("Action failed", event.reason?.message || "Try again.");
});

function showMessage(title, text, color){
    let box = document.querySelector("#page-message");
    if(!box){box=document.createElement("div"); document.body.prepend(box);}
    box.replaceChildren();
    const bold = document.createElement("b");
    bold.textContent = title;
    bold.style.display = "block";
    bold.style.marginBottom = "4px";
    const small = document.createElement("span");
    small.textContent = text;
    box.append(bold, small);
    if(color === "green"){
        box.style.backgroundColor = "#E4EDDA";
    }else{
        box.style.backgroundColor = "#F6E1DA";
    }
    box.style.display = "block";
}


function hideMessage(){
    const box = document.querySelector("#page-message");
    if(box) box.style.display = "none";
}


function formatDate(isoDate, month){
    const date = new Date(isoDate + "T00:00:00");
    return date.toLocaleDateString("en-GB", {day: "2-digit", month: month, year: "numeric"});

}

function today(){
    return new Date().toISOString().slice(0, 10);
}

function childFromUrl(){
    const id = Number(new URLSearchParams(location.search).get("id"));
    const children = state.children;
    return children.find((child) => child.id === id);
}


function setupSignin(){
    const form = document.querySelector("#signin-form");
    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const data = Object.fromEntries(new FormData(form));
        await api("/api/login","POST",data);
        location.href = "Registry.html";
    });
}



function setupRegister(){
    const form = document.querySelector("#register-form");
    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const data = Object.fromEntries(new FormData(form));
        if(data.password !== data.confirmPassword){
            showMessage("Passwords do not match", "Type the same password in both fields.");
            return;
        }
        await api("/api/register","POST",data);
        location.href = "Signin.html";
    });
}


function setupRegistry(){
    const search = document.querySelector("#registry-search");
    const group = document.querySelector("#registry-group");
    const sort = document.querySelector("#registry-sort");
    const rows = document.querySelector("#registry-rows");
    const count = document.querySelector("#registry-count");
    const requestedGroup = new URLSearchParams(location.search).get("group");
    if(["1", "2"].includes(requestedGroup)) group.value = requestedGroup;
    function render(){
        const text = search.value.trim().toLowerCase();
        let children = state.children;
        children = children.filter((child) => (child.fullName + " " + child.guardianName).toLowerCase().includes(text));
        if(group.value !== "all"){
            children = children.filter((child) => child.groupId === group.value);
        }
        if(sort.value === "name"){
            children.sort((a, b) => a.fullName.localeCompare(b.fullName));
        }else{
            children.sort((a, b) => a.birthdate.localeCompare(b.birthdate));
        }
        rows.replaceChildren();
        for(const child of children){
            const row = document.createElement("tr");
            row.style.height = "74px";
            row.style.borderBottom = "1px solid #E4EDDA";
            const values = [child.fullName, formatDate(child.birthdate, "short"), GROUPS[child.groupId], child.guardianName, child.status];
            for(const value of values){
                const cell = document.createElement("td");
                cell.textContent = value;
                cell.style.padding = "0 0 6px 0";
                cell.style.color = "#284D36";
                row.append(cell);
            }
            row.firstChild.style.paddingLeft = "18px";
            row.firstChild.style.fontWeight = "bold";
            row.children[4].style.color = "#5B7550";
            const actions = document.createElement("td");
            actions.style.paddingBottom = "6px";
            const view = document.createElement("button");
            view.type = "button";
            view.textContent = "View";
            view.style.cssText = "width:92px; height:42px; border:none; border-radius:6px; background-color:#284D36; color:white; font-family:inherit; font-size:15px; font-weight:bold; cursor:pointer;";
            view.addEventListener("click", () => {
                location.href = "Childdetail.com.html?id=" + child.id;
            });
            actions.append(view);
            row.append(actions);
            rows.append(row);
        }
        if(children.length === 0){
            count.textContent = "";
            if(state.children.length) showMessage("No results", "Clear the filters and try again.", "green");
            else showMessage("The registry is empty", currentUser().role === "ADMIN" ? "Add the first child to get started." : "No records have been added yet.", "green");
        }else{
            count.textContent = "Showing " + children.length + " children";
            hideMessage();
        }
    }

    search.addEventListener("input", render);
    group.addEventListener("change", render);
    sort.addEventListener("change", render);
    render();
}


function setupChildForm(child){
    const form = document.querySelector("#child-form");
    form.birthdate.max = today();
    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const data = Object.fromEntries(new FormData(form));
        if(data.birthdate > today()){
            showMessage("Invalid birth date", "Choose a birth date that is today or earlier.");
            return;
        }
        const saved = await api("/api/admin/children" + (child ? "/"+child.id : ""),child ? "PUT" : "POST",data);
        data.id = saved.id;
        location.href = "Childdetail.com.html?id=" + data.id;
    });
}


function showMissingChild(){
    for(const control of document.querySelectorAll("#child-form, #edit-child, #delete-child, #confirm-delete, #cancel-delete")) control.hidden = true;
    showMessage("Child not found", "Go back to the registry and choose a child.");
}


function setupEdit(){
    const child = childFromUrl();
    if(!child) return showMissingChild();
    document.querySelector("#edit-subtitle").textContent = "Update " + child.fullName + "'s record.";
    const form = document.querySelector("#child-form");
    for(const name in child){
        if(form.elements[name]){
            form.elements[name].value = child[name];
        }
    }
    document.querySelector("#cancel-child-form").addEventListener("click", () => {
        location.href = "Childdetail.com.html?id=" + child.id;
    });
    setupChildForm(child);
}


function setupDetails(){
    const child = childFromUrl();
    if(!child) return showMissingChild();
    document.querySelector("#child-heading").textContent = child.fullName;
    document.querySelector("#child-subtitle").textContent = "Child record · " + child.status;
    document.querySelector("#full-name").textContent = child.fullName;
    document.querySelector("#birth-date").textContent = formatDate(child.birthdate, "long");
    document.querySelector("#group-name").textContent = GROUPS[child.groupId];
    document.querySelector("#child-status").textContent = child.status;
    document.querySelector("#guardian-name").textContent = child.guardianName;
    document.querySelector("#guardian-email").textContent = child.guardianEmail;
    document.querySelector("#edit-child").addEventListener("click", () => {
        location.href = "Edit.html?id=" + child.id;
    });
    document.querySelector("#delete-child").addEventListener("click", () => {
        location.href = "deletechild.html?id=" + child.id;
    });
}


function setupDelete(){
    const child = childFromUrl();
    if(!child) return showMissingChild();
    document.querySelector("#delete-heading").textContent = "Delete " + child.fullName + "?";
    document.querySelector("#cancel-delete").addEventListener("click", () => {
        location.href = "Childdetail.com.html?id=" + child.id;
    });
    document.querySelector("#confirm-delete").addEventListener("click", async () => {
        await api("/api/admin/children/"+child.id,"DELETE");
        location.href = "Registry.html";
    });
}


function setupStatistics(){
    const children = state.children;

    const enrolled = children.filter((child) => child.status === "Enrolled").length;
    document.querySelector("#count-users").textContent = state.stats.users;
    document.querySelector("#wait-days").textContent = state.stats.days ?? "—";
    document.querySelector("#wait-unit").hidden = state.stats.days == null;
    document.querySelector("#count-enrolled").textContent = enrolled;
    document.querySelector("#count-waitlisted").textContent = children.length - enrolled;

    const groupCounts = Object.fromEntries(Object.keys(GROUPS).map(id => [id, children.filter(child => child.groupId === id).length]));
    const max = Math.max(1, ...Object.values(groupCounts));
    for(const [groupId, groupName] of Object.entries(GROUPS)){
        const inGroup = groupCounts[groupId];
        const name = groupName.toLowerCase();
        document.querySelector("#count-" + name).textContent = inGroup;
        document.querySelector("#bar-" + name).style.width = (inGroup / max) * 100 + "%";
    }
}


function setupGroups(){
    for(const groupId in GROUPS){
        const enrolled = state.children.filter(child => child.groupId === groupId && child.status === "Enrolled").length;
        const count = document.querySelector("#group-" + GROUPS[groupId].toLowerCase() + "-count");
        if(count) count.textContent = enrolled;
    }
}


function setupRoles(){
    const users = state.users;
    const list = document.querySelector("#staff-rows");
    const template = document.querySelector("#staff-row");
    for(const user of users){
        const row = template.content.cloneNode(true);
        row.querySelector(".staff-name").textContent = user.fullName;
        const select = row.querySelector("select");
        select.value = user.role;
        if(user.id === currentUser().id){
            select.disabled = true;
            row.querySelector("button").disabled = true;
        }
        row.querySelector("button").addEventListener("click", async () => {
            await api("/api/admin/staff/"+user.id,"PUT",{role:select.value});
            user.role=select.value;
            const roleName = user.role === "ADMIN" ? "Administrator" : user.role === "PARENT" ? "Parent or guardian" : "Educator";
            showMessage("Role saved", user.fullName + " is now " + roleName + ".", "green");

        });
        list.append(row);
    }
}


function currentUser(){
    return state?.user;
}


function applyRole(user){
    if(user.role === "PARENT"){
        document.querySelector("#current-role").textContent = "Parent or guardian";
        for(const element of document.querySelectorAll("[data-admin-only]")){
            element.style.display = "none";
        }
    }else if(user.role === "ADMIN"){
        document.querySelector("#current-role").textContent = "Administrator";
    }else{
        document.querySelector("#current-role").textContent = "Educator";
        for(const element of document.querySelectorAll("[data-admin-only]")){
            element.style.display = "none";
        }
        const subtitle = document.querySelector("[data-educator-text]");
        if(subtitle){
            subtitle.textContent = subtitle.dataset.educatorText;
        }
    }
    document.querySelector("#signout").addEventListener("click", async () => {
        await api("/api/logout","POST",{});
        location.href = "Signin.html";
    });
}


function setupParent(){
    state = null;
    api("/api/parent/state").then((parentState) => {
        state = parentState;

        const container = document.querySelector("#parent-children");
        container.replaceChildren();

        for(const child of parentState.children){
            const card = document.createElement("div");
            card.style.cssText = "background:#FFFEFE;border:1px solid #E3DEF1;border-radius:14px;padding:20px;";

            const title = document.createElement("h3");
            title.textContent = child.fullName;
            title.style.cssText = "margin:0 0 8px;font-size:21px;";

            const group = document.createElement("p");
            group.textContent = GROUPS[child.groupId] + " · " + child.status;
            group.style.cssText = "margin:0 0 14px;color:#705B98;";

            const attendance = document.createElement("p");
            attendance.textContent = "Today: " + (child.attendance || "Not recorded");
            attendance.style.cssText = "margin:0;font-weight:bold;color:#554B83;";

            card.append(title, group, attendance);
            container.append(card);
        }

        if(parentState.children.length === 0){
            const empty = document.createElement("p");
            empty.textContent = "No children are linked to this account. Use the guardian email from the nursery record.";
            container.append(empty);
        }

        const scheduleContainer = document.querySelector("#parent-schedule");
        scheduleContainer.replaceChildren();

        const groupIds = [...new Set(parentState.children.map(child => child.groupId))];
        for(const groupId of groupIds){
            const heading = document.createElement("h3");
            heading.textContent = GROUPS[groupId];
            heading.style.cssText = "font-size:17px;margin:10px 0;";

            const table = document.createElement("table");
            table.style.cssText = "width:100%;border-collapse:collapse;color:#705B98;font-size:14px;";
            for(const [time, activity] of parentState.schedule[groupId]){
                const row = document.createElement("tr");
                const timeCell = document.createElement("td");
                const activityCell = document.createElement("td");
                timeCell.textContent = time;
                activityCell.textContent = activity;
                timeCell.style.cssText = "width:100px;padding:7px 4px;border-bottom:1px solid #E3DEF1;font-weight:bold;";
                activityCell.style.cssText = "padding:7px 4px;border-bottom:1px solid #E3DEF1;";
                row.append(timeCell, activityCell);
                table.append(row);
            }
            scheduleContainer.append(heading, table);
        }

        const invoiceContainer = document.querySelector("#parent-invoices");
        invoiceContainer.replaceChildren();
        if(parentState.invoices.length === 0){
            const empty = document.createElement("p");
            empty.textContent = "No invoices yet.";
            invoiceContainer.append(empty);
        }else{
            for(const invoice of parentState.invoices){
                const child = parentState.children.find(item => item.id === invoice.childId);
                const row = document.createElement("div");
                row.style.cssText = "display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid #E3DEF1;";

                const left = document.createElement("div");
                left.textContent = (child?.fullName || "Child") + " · " + invoice.month;

                const status = document.createElement("strong");
                status.textContent = invoice.status;
                status.style.color = invoice.status === "Paid" ? "#5B7550" : "#A6536B";

                row.append(left, status);
                invoiceContainer.append(row);
            }
        }
    }).catch(error => {
        showMessage("Could not load parent dashboard", error.message);
    });
}

const PAGES = {
    signin: setupSignin,
    register: setupRegister,
    registry: setupRegistry,
    add: () => setupChildForm(),
    edit: setupEdit,
    details: setupDetails,
    delete: setupDelete,
    statistics: setupStatistics,
    groups: setupGroups,
    roles: setupRoles,
    parent: setupParent
};


async function start(){
    const page = document.body.dataset.page;

    if(page === "parent"){
        applyRole({role:"PARENT"});
        if(PAGES[page]) PAGES[page]();
        return;
    }

    if(page !== "signin" && page !== "register" && page !== "parent") state=await api("/api/state");
    const user = currentUser();
    if(page !== "signin" && page !== "register"){
        if(!user){
            location.href = "Signin.html";
            return;
        }
        applyRole(user);
        if(document.body.dataset.access === "admin" && user.role !== "ADMIN"){
            showMessage("Access denied", "Your account does not have permission for this action.");
            return;
        }
    }
    if(PAGES[page]){
        PAGES[page]();
    }
}

start();
