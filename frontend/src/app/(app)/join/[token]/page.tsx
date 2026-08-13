import { JoinGroupInvite } from "@/components/chat/JoinGroupInvite";

export default async function JoinGroupInvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <JoinGroupInvite token={token} />;
}
