import { redirect } from "next/navigation";
export default async function LegacyConversationPage({ params }: { params: Promise<{ id: string }> }) { redirect(`/chats/${(await params).id}`); }
