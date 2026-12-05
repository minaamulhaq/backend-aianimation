import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd());

const started = Date.now();
const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
  method: "POST",
  headers: {
    Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    model: process.env.OPENROUTER_MODEL,
    messages: [
      { role: "system", content: "You are a motion graphic art director. Return JSON {title,direction,scenes:[{description,startFrame,endFrame}]}. Scenes must be sequential and cover frames 0 through 150." },
      { role: "user", content: JSON.stringify({prompt:"Make a polished five-second kinetic typography video about creativity",seconds:5,ratio:"16:9",fps:30,durationInFrames:150,width:1920,height:1080}) },
    ],
    max_tokens: 7000,
    response_format: { type: "json_object" },
  }),
});

const body = await response.json().catch(() => ({}));
console.log(JSON.stringify({
  status: response.status,
  elapsedMs: Date.now() - started,
  model: body.model ?? process.env.OPENROUTER_MODEL,
  finishReason: body.choices?.[0]?.finish_reason ?? null,
  contentLength: body.choices?.[0]?.message?.content?.length ?? null,
  errorCode: body.error?.code ?? null,
  errorMessage: body.error?.message ?? null,
}, null, 2));
