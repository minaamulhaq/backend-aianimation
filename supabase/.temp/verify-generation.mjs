import nextEnv from "@next/env";
import { createClerkClient } from "@clerk/backend";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
nextEnv.loadEnvConfig(process.cwd());
const clerk=createClerkClient({secretKey:process.env.CLERK_SECRET_KEY});
const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
let fixture,projectId;
try{
 fixture=await clerk.users.createUser({externalId:"generation-check-"+randomUUID(),skipPasswordRequirement:true});
 const session=await clerk.sessions.createSession({userId:fixture.id});
 async function request(path,method="GET",data){
  const {jwt}=await clerk.sessions.getToken(session.id); const claims=JSON.parse(Buffer.from(jwt.split(".")[1],"base64url").toString()); const wait=Math.max(0,Math.max(claims.iat,claims.nbf)*1000-Date.now()+1000); if(wait>0)await new Promise(r=>setTimeout(r,Math.min(wait,12000)));
  const r=await fetch("http://localhost:3000"+path,{method,headers:{Authorization:"Bearer "+jwt,Origin:"http://localhost:3000","Content-Type":"application/json"},body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(40000)});
  const result=await r.json();if(!r.ok)throw new Error(path+" "+r.status+" "+result.error);return result;
 }
 await request("/api/auth/sync-user","POST");
 const p=await request("/api/studio","POST",{action:"project",prompt:"Make a polished five-second kinetic typography video about creativity. Reveal the words IDEAS INTO MOTION over three seamless scenes with animated orange circles, confident white type and a charcoal background.",seconds:5,ratio:"16:9",shared:false});
 projectId=p.projectId;
 const path="/api/projects/"+projectId+"/generate";
 const first=await request(path,"POST",{}),second=await request(path,"POST",{});
 if(first.generation.run_id!==second.generation.run_id)throw new Error("Duplicate generation request created another run.");
 console.log("Project queued. Duplicate request uses the same run.");
 let previous="";
 for(let i=0;i<150;i++){
  const {generation}=await request(path);
  if(generation?.status!==previous){console.log("Workflow status:",generation?.status,generation?.progress);previous=generation?.status}
  if(generation?.status==="failed")throw new Error(generation.error);
  if(generation?.status==="completed"){
   if(!generation.composition_code||!generation.theme||!generation.brief)throw new Error("Artifacts missing.");
   console.log("PASS: AI brief, dynamic theme and Remotion source saved.");
   break;
  }
  if(i===149)throw new Error("Workflow did not complete in time.");
  await new Promise(r=>setTimeout(r,4000));
 }
}finally{
 if(projectId){const {error}=await db.from("projects").delete().eq("id",projectId);if(error)console.error("Fixture project cleanup failed:",error.code)}
 if(fixture){await db.from("users").delete().eq("id",fixture.id);await clerk.users.deleteUser(fixture.id);console.log("Temporary generation fixtures removed.")}
}

