export interface MobiHeaderInfo {
  compression: number;
  encryptionType: number;
  textLength: number;
  textRecordCount: number;
  recordSize: number;
  encoding: string;
  fullName: string;
  firstImageIndex: number;
  exthFlags: number;
  kf8BoundaryIndex?: number;
  extraDataFlags?: number;
  /** KF8 only: record with the table of the text parts (HTML, styles, SVG images). */
  fdstIndex?: number;
}

export interface MobiExthMetadata {
  title?: string;
  author?: string;
  description?: string;
  coverOffset?: number;
  thumbnailOffset?: number;
  kf8BoundaryIndex?: number;
}

export interface MobiParsedDocument {
  metadata: MobiExthMetadata;
  htmlContent: string;
}
