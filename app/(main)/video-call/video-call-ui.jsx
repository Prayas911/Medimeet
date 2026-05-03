"use client";

import {
  StreamCall,
  StreamVideo,
  StreamVideoClient,
  CallControls,
  SpeakerLayout,
} from "@stream-io/video-react-sdk";
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";

export default function VideoCall({ callId, token, apiKey, user }) {
  const [client, setClient] = useState(null);
  const [call, setCall] = useState(null);
  const router = useRouter();

  useEffect(() => {
    if (!token || !apiKey || !callId || !user) return;

    const videoClient = new StreamVideoClient({
      apiKey,
      user: {
        id: user.id,
        name: user.name || "User",
      },
      token,
    });

    const callInstance = videoClient.call("default", callId);

    callInstance.join({ create: true });

    setClient(videoClient);
    setCall(callInstance);

    return () => {
      callInstance.leave();
      videoClient.disconnectUser();
    };
  }, [token, apiKey, callId, user]);

  if (!client || !call) {
    return (
      <div className="flex items-center justify-center h-screen">
        <Loader2 className="animate-spin h-10 w-10 text-emerald-400" />
      </div>
    );
  }

  return (
    <StreamVideo client={client}>
      <StreamCall call={call}>
        <div className="h-screen flex flex-col">
          <div className="flex-1">
            <SpeakerLayout />
          </div>
          <div className="p-4 flex justify-center">
            <CallControls onLeave={() => router.push("/appointments")} />
          </div>
        </div>
      </StreamCall>
    </StreamVideo>
  );
}