export type OverlapReport = {
  comparisons: {
    id: string;
    paths: string[];
    truncated: boolean;
    differentBase: boolean;
    unavailable: boolean;
  }[];
  /** Includes skipped peers, incomplete path lists and unavailable comparisons. */
  truncated: boolean;
};
