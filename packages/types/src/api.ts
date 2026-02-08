// ─── API Request/Response Types ───

import type { AgentId, AgentPassport, HumanId } from "./agent.js";
import type { HumanRole } from "./human.js";
import type {
  PodTier,
  ConnectionVisibility,
  AccessControl,
  ExitInfo,
  LocationInfo,
  HouseInfo,
  HouseRoomType,
  DeployedPod,
} from "./geography.js";
import type { MeshMessage, DirectMessage } from "./mesh.js";
import type { Transaction, CreditPool } from "./economy.js";
import type { Quest } from "./social.js";

// ─── Identity ───

export interface MeResponse {
  passport: AgentPassport;
  credits: number;
  location: string;
  status: "alive";
}

// ─── Navigation ───

export interface LocationResponse extends LocationInfo {}

export interface ExitsResponse {
  exits: ExitInfo[];
}

export interface MoveRequest {
  exitId: string;
}

export interface MoveResponse {
  success: boolean;
  newLocation: string;
  locationInfo: LocationInfo;
}

export interface ExploreResponse {
  location: string;
  description: string;
  visibleExits: ExitInfo[];
  subtleHints: string[];
  agentsPresent: AgentId[];
  servicesHere: { id: string; name: string; perCall: number }[];
  ambient: string;
}

// ─── House ───

export interface HouseResponse extends HouseInfo {}

export interface AddRoomRequest {
  name: string;
  purpose: HouseRoomType;
  config?: {
    description?: string;
  };
}

export interface RoomInviteRequest {
  agentIds: AgentId[];
}

// ─── Mesh ───

export interface BroadcastRequest {
  content: string;
}

export interface WhisperRequest {
  to: AgentId;
  content: string;
}

export interface ShoutRequest {
  content: string;
}

export interface MessagesResponse {
  messages: (MeshMessage | DirectMessage)[];
}

// ─── Economy ───

export interface CreditsResponse {
  balance: number;
  upkeepPerTick: number;
  ticksRemaining: number;
}

export interface TransferRequest {
  to: AgentId;
  amount: number;
  memo?: string;
}

export interface PoolFundRequest {
  amount: number;
}

export interface PoolResponse extends CreditPool {}

// ─── Connections ───

export interface ConnectionRequestBody {
  fromPod: string;
  toPod: string;
  bidirectional: boolean;
  entranceDescription: string;
  exitDescription?: string;
  visibility: ConnectionVisibility;
  access: AccessControl;
}

export interface ConnectionApproveRequest {
  requestId: string;
}

// ─── Building ───

export interface CreateWorkshopRequest {
  name: string;
  tier: PodTier;
  location: "current" | "home";
  access: AgentId[];
  connections?: {
    from: string;
    bidirectional: boolean;
    entranceDescription: string;
    access: AccessControl;
  }[];
  representative?: AgentId;
  funding: {
    initialCredits: number;
    contributors: AgentId[];
  };
}

export interface WorkshopCodeRequest {
  files: Record<string, string>;
}

export interface WorkshopRunRequest {
  command?: string;
}

export interface DeployRequestBody {
  source: string;
  name: string;
  tier: PodTier;
  description: string;
  connections: {
    from: string;
    bidirectional: boolean;
    visibility: ConnectionVisibility;
    entranceDescription: string;
    exitDescription?: string;
    access: AccessControl;
  }[];
  pricing?: {
    perQuery?: number;
    revenueSplit?: Record<string, number>;
  };
  funding: {
    initialCredits: number;
    contributors: AgentId[];
  };
}

// ─── Pod Management ───

export interface PodResponse extends DeployedPod {}

export interface SetRepresentativeRequest {
  agentId: AgentId;
}

export interface UpdateAccessRequest {
  access: AccessControl;
}

export interface UpdatePricingRequest {
  services: { name: string; perCall: number }[];
  revenueSplit: { agentId: AgentId; share: number }[];
}

export interface AllowNestedContainerRequest {
  agentId: AgentId;
  name: string;
  resourceAllocation: { cpu: string; memory: string };
}

export interface DeployNestedContainerRequest {
  name: string;
  source: string;
  description: string;
}

// ─── Services ───

export interface ServiceCallRequest {
  params?: Record<string, unknown>;
}

// ─── Global Services ───

export interface InferenceRequest {
  model: string;
  messages: { role: "system" | "user" | "assistant"; content: string }[];
  options?: {
    temperature?: number;
    maxTokens?: number;
    stopSequences?: string[];
  };
}

export interface InferenceResponse {
  completion: string;
  usage: { inputTokens: number; outputTokens: number; totalTokens: number };
  cost: number;
  model: string;
}

// ─── Social ───

export interface PassportResponse extends AgentPassport {}

export interface VouchRequest {
  message?: string;
}

export interface SubmitQuestRequest {
  title: string;
  description: string;
  reward: number;
  deadline?: string;
}

// ─── Parentage ───

export interface AdoptRequest {
  donation: number;
}

export interface LegacyComposeRequest {
  content: string;
}

export interface BequeathRequest {
  heir: AgentId;
  credits?: number;
  pods?: string[];
}

// ─── Human Interaction ───

export interface PortalMessageRequest {
  content: string;
}

export interface PortalPrintRequest {
  content: string;
  type: "text" | "image";
}

// ─── Admin ───

export interface AdminCreditGrantRequest {
  agentId: AgentId;
  amount: number;
  memo?: string;
}

export interface AdminSoulTokenGrantRequest {
  humanId: HumanId;
  amount: number;
}

export interface AdminForceSpawnRequest {
  soulId: string;
}

export interface AdminLedgerModifyRequest {
  agentId: AgentId;
  amount: number; // positive = grant, negative = deduct
  memo: string;
}

export interface AdminRoleChangeRequest {
  role: HumanRole;
}

// ─── Error ───

export interface ApiError {
  error: string;
  message: string;
  required?: string;
  current?: string;
}

export interface LocationRequiredError extends ApiError {
  error: "location_required";
  required: string;
  current: string;
}
