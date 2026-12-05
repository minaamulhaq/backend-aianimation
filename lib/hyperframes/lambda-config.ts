export type HyperframesLambdaConfig = { region: string; bucketName: string; stateMachineArn: string };

export function readHyperframesLambdaConfig(
  env: Record<string, string | undefined> = process.env,
  nodeEnv = env.NODE_ENV,
): HyperframesLambdaConfig | null {
  const hyperframesRegion = env.HYPERFRAMES_LAMBDA_REGION;
  const bucketName = env.HYPERFRAMES_LAMBDA_BUCKET;
  const stateMachineArn = env.HYPERFRAMES_LAMBDA_STATE_MACHINE_ARN;
  if (!hyperframesRegion && !bucketName && !stateMachineArn) {
    if (nodeEnv === "production") {
      throw new Error("HyperFrames Lambda must be configured for production exports. Set HYPERFRAMES_LAMBDA_REGION, HYPERFRAMES_LAMBDA_BUCKET, and HYPERFRAMES_LAMBDA_STATE_MACHINE_ARN.");
    }
    return null;
  }
  const region = hyperframesRegion || env.REMOTION_AWS_REGION;
  if (!region || !bucketName || !stateMachineArn) {
    throw new Error("HyperFrames Lambda is partially configured. Set HYPERFRAMES_LAMBDA_REGION, HYPERFRAMES_LAMBDA_BUCKET, and HYPERFRAMES_LAMBDA_STATE_MACHINE_ARN.");
  }
  return { region, bucketName, stateMachineArn };
}
