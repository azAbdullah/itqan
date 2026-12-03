// node tools/restore-check.cjs private/<backup>.sql : restores a D1 export in memory and counts its rows.
const {DatabaseSync}=require("node:sqlite");const fs=require("fs");const d=new DatabaseSync(":memory:");
let sql=fs.readFileSync(process.argv[2],"utf8");const view="CREATE VIEW version_guard AS SELECT user_id, version AS expected FROM plan_state;";
const i=sql.search(/CREATE TRIGGER version_guard_check/);if(i<0)throw "no trigger";
// D1's export leaves out (or puts last) the view its trigger needs.
sql=sql.replace(/CREATE VIEW version_guard[^;]*;/g,"");sql=sql.slice(0,i)+view+"\n"+sql.slice(i);
d.exec("PRAGMA foreign_keys=OFF;");d.exec(sql);
const T=["users","invites","plan_state","configs","days","memorized","events","legacy","imports","pauses","admin_actions"];const n=()=>T.map(t=>t+":"+d.prepare("SELECT count(*) n FROM "+t).get().n).join(" ");
console.log("restored",n());console.log(JSON.stringify(d.prepare("PRAGMA integrity_check").get()),d.prepare("PRAGMA foreign_key_check").all().length);
console.log(d.prepare("SELECT name,type FROM sqlite_master WHERE type IN ('trigger','view')").all().length,"triggers/views");
