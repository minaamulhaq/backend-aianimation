const maxEditorAnimationLayers = 24;

export function buildEditorCompositeFilterGraph(overlayCount: number) {
  if (!Number.isInteger(overlayCount) || overlayCount < 0 || overlayCount > maxEditorAnimationLayers) {
    throw new Error(`The editor compositor supports zero to ${maxEditorAnimationLayers} animation layers.`);
  }
  if (overlayCount === 0) return "";

  const filters: string[] = [];
  let previous = "0:v";
  for (let index = 0; index < overlayCount; index += 1) {
    const output = `composite${index}`;
    filters.push(`[${previous}][${index + 1}:v]overlay=0:0:eof_action=pass:format=auto[${output}]`);
    previous = output;
  }
  return filters.join(";");
}
