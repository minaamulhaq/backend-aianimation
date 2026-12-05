import nextEnv from "@next/env";
import { createClerkClient } from "@clerk/backend";
nextEnv.loadEnvConfig(process.cwd());
const clerk=createClerkClient({secretKey:process.env.CLERK_SECRET_KEY});
const {data}=await clerk.jwtTemplates.list({limit:100});
const name="aivid-supabase";
const existing=data.find(t=>t.name===name);
if(existing){
 if(existing.claims?.role!=="authenticated" || existing.customSigningKey) throw new Error("Existing app template differs. Review before changing.");
 console.log("App database JWT template already configured.");
}else{
 await clerk.jwtTemplates.create({name,claims:{role:"authenticated",aud:"authenticated"},lifetime:60,allowedClockSkew:5,customSigningKey:false});
 console.log("Created app database JWT template with authenticated role and Clerk signing key.");
}
