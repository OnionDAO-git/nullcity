// ─── Framework System Types ───

export interface FrameworkDefinition {
  id: string;
  name: string;
  description: string;
  image: string;
  version: string;
  envSchema: FrameworkEnvVar[];
  resources: FrameworkResources;
  status: FrameworkStatus;
  creatorId: string;
  repoUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FrameworkResources {
  cpuRequest: string;
  cpuLimit: string;
  memoryRequest: string;
  memoryLimit: string;
}

export interface FrameworkEnvVar {
  name: string;
  description: string;
  type: "string" | "number" | "boolean";
  required: boolean;
  default?: string;
}

export type FrameworkStatus = "active" | "deprecated" | "disabled";

export interface FrameworkSummary {
  id: string;
  name: string;
  description: string;
  version: string;
  status: FrameworkStatus;
}
