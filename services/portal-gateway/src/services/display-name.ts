import { inArray } from "drizzle-orm";
import { db, residents, visitors } from "@worldbox/db";

export async function senderDisplayNames(senderIds: string[]): Promise<Map<string, string>> {
  const uniqueIds = [...new Set(senderIds.filter(Boolean))];
  const names = new Map<string, string>();

  if (uniqueIds.length === 0) {
    return names;
  }

  const [residentRows, visitorRows] = await Promise.all([
    db
      .select({ id: residents.id, name: residents.name })
      .from(residents)
      .where(inArray(residents.id, uniqueIds)),
    db
      .select({ id: visitors.id, displayName: visitors.displayName })
      .from(visitors)
      .where(inArray(visitors.id, uniqueIds)),
  ]);

  for (const resident of residentRows) {
    names.set(resident.id, resident.name);
  }

  for (const visitor of visitorRows) {
    names.set(visitor.id, visitor.displayName);
  }

  return names;
}

export async function senderDisplayName(senderId: string): Promise<string> {
  const names = await senderDisplayNames([senderId]);
  return names.get(senderId) ?? senderId;
}
