import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import * as dateFns from "date-fns";

const payload = {employeeId:"0123456789abcdef01234567",startDateKey:"2026-11-01",endDateKey:"2026-12-31",baseMinutes:360,maxAdditionalMinutes:60,weekdays:[1,2,3,4,5],intervals:[{startTime:"12:30",endTime:"13:00"},{startTime:"17:30",endTime:"18:00"}]};
function load(context,path) {
  vm.runInContext(readFileSync(new URL(`../${path}`,import.meta.url),"utf8").replace(/^import[\s\S]*?from ["'][^"']+["'];\n/gm,"").replace(/export /g,""),context);
}
function setup(permissions = ["planner.settings.manage"]) {
  let stored = null;
  const context=vm.createContext({ ...dateFns, Date,
    mongoose:{isValidObjectId:value=>/^[a-f0-9]{24}$/.test(value||"")},
    NextResponse:Response,
    getAuthenticatedUser:async()=>({username:"test",permissions}),
    hasAccessPermission:(user,permission)=>user.permissions.includes(permission),
    connectToDatabase:async()=>{},
    formatEcuadorDateKey:()=>"2026-12-10",
    Employee:{exists:async()=>true},
    JornadaAuthorization:{
      create:async data=>{stored={...structuredClone(data),_id:"abcdef0123456789abcdef01",__v:0};return{toObject:()=>structuredClone(stored)};},
      findById:()=>({lean:async()=>structuredClone(stored)}),
      findOneAndUpdate:(filter,update)=>({lean:async()=>{
        if(filter.__v!==stored.__v)return null;
        stored.versions.push(structuredClone(update.$push.versions));stored.__v++;
        return structuredClone(stored);
      }}),
    },
  });
  load(context,"modules/planner/lib/planning/holidays.js");
  load(context,"modules/planner/lib/planning/jornadaAuthorizations.js");
  load(context,"modules/planner/api/planning/authorizations/jornadas/route.js");
  // Date validation uses the production helper; isolate timezone construction only.
  context.makeEcuadorDate=(year,month,day)=>new Date(Date.UTC(year,month,day,5));
  return {context,getStored:()=>structuredClone(stored)};
}
const request = body=>({json:async()=>structuredClone(body)});

test("an authorization created today can cover previous working days of December only",async()=>{
  const {context,getStored}=setup();
  const response=await context.POST(request({...payload,startDateKey:"2026-12-01"}));
  assert.equal(response.status,201);
  const stored=getStored();
  assert.equal(stored.employee,payload.employeeId);
  assert.equal(stored.versions[0].effectiveFromDateKey,"2026-12-01");
  for(const date of ["2026-12-01","2026-12-02","2026-12-03","2026-12-04","2026-12-07","2026-12-08","2026-12-09"]){
    assert.equal(context.resolveJornadaVersion(stored,date).baseMinutes,360);
  }
  assert.equal(context.resolveJornadaVersion(stored,"2026-11-30"),null);
  assert.equal(context.resolveJornadaVersion(stored,"2026-12-05"),null);
  assert.equal(context.resolveJornadaVersion(stored,"2027-01-01"),null);
});

test("create, edit and finish preserve historical authorization and reject stale revisions",async()=>{
  const {context,getStored}=setup();
  assert.equal((await context.POST(request(payload))).status,201);
  let stored=getStored();
  assert.equal(context.resolveJornadaVersion(stored,"2026-11-04").maxAdditionalMinutes,60);
  assert.equal((await context.PUT(request({...payload,id:stored._id,revision:0,maxAdditionalMinutes:30}))).status,200);
  stored=getStored();
  assert.equal(context.resolveJornadaVersion(stored,"2026-11-04").maxAdditionalMinutes,60);
  assert.equal(context.resolveJornadaVersion(stored,"2026-12-10").maxAdditionalMinutes,30);
  assert.equal((await context.PUT(request({...payload,id:stored._id,revision:0}))).status,409);
  assert.equal((await context.PUT(request({id:stored._id,revision:1,action:"end"}))).status,200);
  stored=getStored();
  assert.equal(context.resolveJornadaVersion(stored,"2026-12-10"),null);
  assert.equal(context.resolveJornadaVersion(stored,"2026-11-04").maxAdditionalMinutes,60);
});

test("read-only settings users cannot create or edit jornada authorizations",async()=>{
  const {context,getStored}=setup(["planner.settings.view"]);
  assert.equal((await context.POST(request(payload))).status,403);
  assert.equal((await context.PUT(request(payload))).status,403);
  assert.equal(getStored(),null);
});

test("proxy permits only the appropriate planning settings permission",()=>{
  const context=vm.createContext({});load(context,"proxy.js");
  const path="/api/planner/planning/authorizations/jornadas";
  assert.equal(context.canAccessApi(path,"GET",new Set(["planner.settings.view"])),true);
  assert.equal(context.canAccessApi(path,"POST",new Set(["planner.settings.manage"])),true);
  assert.equal(context.canAccessApi(path,"PUT",new Set(["planner.settings.view"])),false);
  assert.equal(context.canAccessApi(path,"GET",new Set(["planner.attendance.view"])),false);
});
