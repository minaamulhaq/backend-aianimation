import nextEnv from "@next/env"; const { loadEnvConfig } = nextEnv;
import { createClerkClient } from "@clerk/backend";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
loadEnvConfig(process.cwd());
const clerk=createClerkClient({secretKey:process.env.CLERK_SECRET_KEY});
let fixture;
try {
 fixture=await clerk.users.createUser({externalId:"verification-"+randomUUID(),skipPasswordRequirement:true});
 const session=await clerk.sessions.createSession({userId:fixture.id});
 const {jwt}=await clerk.sessions.getToken(session.id,"aivid-supabase");
 const claims=JSON.parse(Buffer.from(jwt.split(".")[1],"base64url").toString());
 console.log("Temporary test token issuer",claims.iss,"role",claims.role??"(missing)");
 const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,{accessToken:async()=>jwt,auth:{persistSession:false}});
 for(const table of ["users","projects","project_messages"]){
  const {error}=await db.from(table).select("id").limit(1);
  console.log(table,error?error.code+": "+error.message:"signed-in query OK");
  if(error)process.exitCode=1;
 }
} finally {
 if(fixture){await clerk.users.deleteUser(fixture.id);console.log("Temporary test account removed.");}
}



