import VideoCall from "./video-call-ui";
import { generateVideoToken } from "@/actions/appointments";
import { db } from "@/lib/prisma";

export default async function VideoCallPage({ searchParams }) {
  const appointmentId = searchParams?.appointmentId;

  if (!appointmentId) {
    return <div>Missing appointment</div>;
  }

  const appointment = await db.appointment.findUnique({
    where: { id: appointmentId },
    include: { patient: true },
  });

  const { token, apiKey, callId } =
    await generateVideoToken(appointmentId);

  return (
    <VideoCall
      callId={callId}
      token={token}
      apiKey={apiKey}
      user={appointment.patient}
    />
  );
}