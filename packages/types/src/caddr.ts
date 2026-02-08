// ─── CADDR (Communication Address) ───

export interface CaddrAddress {
  id: string;
  residentId: string | null;
  visitorId: string | null;
  createdAt: string;
}

export interface CaddrMessage {
  id: string;
  caddrId: string;
  fromId: string;
  fromType: "resident" | "visitor";
  replyToCaddr: string | null;
  content: string;
  read: boolean;
  timestamp: string;
}
