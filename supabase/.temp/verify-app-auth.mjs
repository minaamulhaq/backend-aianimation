import nextEnv from "@next/env";
import {createClerkClient} from "@clerk/backend";
import {randomUUID} from "node:crypto";
import {execFileSync} from "node:child_process";
nextEnv.loadEnvConfig(process.cwd());
const clerk=createClerkClient({secretKey:process.env.CLERK_SECRET_KEY});
let fixture;
try {
 fixture=await clerk.users.createUser({externalId:"verification-"+randomUUID(),skipPasswordRequirement:true});
 const session=await clerk.sessions.createSession({userId:fixture.id});
 const {jwt}=await clerk.sessions.getToken(session.id);
 for(const [path,method] of [["/api/auth/sync-user","POST"],["/api/studio","GET"]]){
  const response=await fetch("http://localhost:3000"+path,{method,headers:{Authorization:"Bearer "+jwt,Origin:"http://localhost:3000"},signal:AbortSignal.timeout(25000)});
  const result=await response.json();
  console.log(path,"HTTP",response.status);
  if(!response.ok)throw new Error(result.error||"Request failed");
 }
}finally{
 if(fixture){
  try{
   if(!/^user_[a-zA-Z0-9]+$/.test(fixture.id))throw new Error("Unexpected fixture ID");
   execFileSync(process.execPath,["node_modules/supabase/dist/supabase.js","db","query","--linked","--project-ref","yiwgytmpfgucyfzipldq","delete from public.users where id='"+fixture.id+"'"],{stdio:["ignore","ignore","pipe"]});
  }finally{await clerk.users.deleteUser(fixture.id);console.log("Temporary verification account removed.")}
 }
}
