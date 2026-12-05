export const clipRatios = ["9:16", "1:1", "16:9"] as const;
export type ClipRatio = typeof clipRatios[number];

export const clipDurationRanges = ["30-45", "30-60", "45-60", "60-90", "90-120"] as const;
export type ClipDurationRange = typeof clipDurationRanges[number];

export const captionStyles = ["auto", "minimal", "bold", "classic"] as const;
export type CaptionStyle = typeof captionStyles[number];

export const clipInstructionsMaxLength = 300;
