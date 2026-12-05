import nextEnv from "@next/env";
import {createClient} from "@supabase/supabase-js";
nextEnv.loadEnvConfig(process.cwd());
const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const {data,error}=await db.from("project_generations").select("project_id,run_id,request_type,credit_cost,status,progress,error,updated_at").eq("project_id","76a18e4a-5a8b-4197-a10b-45564343b6af").single();
if(error)throw error;
console.log(JSON.stringify(data,null,2));
