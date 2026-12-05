import {Inngest} from "inngest";
const client=new Inngest({id:"ai-vid",isDev:true});
const event={
  id:"motion-623b2446-4f8f-4ce2-a090-33c752013fd1",
  name:"video/generation.requested",
  data:{projectId:"76a18e4a-5a8b-4197-a10b-45564343b6af",runId:"623b2446-4f8f-4ce2-a090-33c752013fd1"},
};
const result=await client.send(event);
console.log(JSON.stringify({ids:result.ids}));
