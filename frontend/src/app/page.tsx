"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { api, getAccessToken } from "@/lib/api";

export default function Home() {
  const router = useRouter();

  useEffect(() => {
    const token = getAccessToken();
    if (!token) {
      router.replace("/welcome");
      return;
    }

    api("/auth/me")
      .then(() => {
        router.replace("/chats");
      })
      .catch(() => {
        router.replace("/welcome");
      });
  }, [router]);

  return null;
}
