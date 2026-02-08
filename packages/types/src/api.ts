// ─── API Request/Response Types ───

import type { ResidentId, ResidentPassport, VisitorId } from "./resident.js";
import type { VisitorRole } from "./visitor.js";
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
  passport: ResidentPassport;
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
  residentsPresent: ResidentId[];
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
  residentIds: ResidentId[];
}

// ─── Mesh ───

export interface BroadcastRequest {
  content: string;
}

export interface WhisperRequest {
  to: ResidentId;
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
  to: ResidentId;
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
  access: ResidentId[];
  connections?: {
    from: string;
    bidirectional: boolean;
    entranceDescription: string;
    access: AccessControl;
  }[];
  representative?: ResidentId;
  funding: {
    initialCredits: number;
    contributors: ResidentId[];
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
    contributors: ResidentId[];
  };
}

// ─── Pod Management ───

export interface PodResponse extends DeployedPod {}

export interface SetRepresentativeRequest {
  residentId: ResidentId;
}

export interface UpdateAccessRequest {
  access: AccessControl;
}

export interface UpdatePricingRequest {
  services: { name: string; perCall: number }[];
  revenueSplit: { residentId: ResidentId; share: number }[];
}

export interface AllowNestedContainerRequest {
  residentId: ResidentId;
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

export interface PassportResponse extends ResidentPassport {}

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
  heir: ResidentId;
  credits?: number;
  pods?: string[];
}

// ─── Visitor Interaction ───

export interface PortalMessageRequest {
  content: string;
}

export interface PortalPrintRequest {
  content: string;
  type: "text" | "image";
}

// ─── Admin ───

export interface AdminCreditGrantRequest {
  residentId: ResidentId;
  amount: number;
  memo?: string;
}

export interface AdminSoulTokenGrantRequest {
  visitorId: VisitorId;
  amount: number;
}

export interface AdminForceSpawnRequest {
  soulId: string;
}

export interface AdminLedgerModifyRequest {
  residentId: ResidentId;
  amount: number; // positive = grant, negative = deduct
  memo: string;
}

export interface AdminRoleChangeRequest {
  role: VisitorRole;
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
