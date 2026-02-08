// ─── CADDR (Communication Address) ───

export interface CaddrAddress {
  id: string;
  agentId: string | null;
  humanId: string | null;
  createdAt: string;
}

export interface CaddrMessage {
  id: string;
  caddrId: string;
  fromId: string;
  fromType: "agent" | "human";
  replyToCaddr: string | null;
  content: string;
  read: boolean;
  timestamp: string;
}
