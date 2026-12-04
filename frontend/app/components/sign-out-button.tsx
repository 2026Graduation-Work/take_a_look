"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { DEMO_PRIVACY_DISPOSAL, DEMO_PRIVACY_STORAGE } from "@/lib/privacy";
import ConfirmButton from "./confirm-button";
import { useOnboarding } from "./onboarding-provider";

export default function SignOutButton({ className, label }: { className?: string; label?: string } = {}) {
  const router = useRouter();
  const { state, logOut } = useOnboarding();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function handleSignOut() {
    setSubmitting(true);
    setError("");
    try {
      await logOut();
      router.replace("/login");
    } catch (signOutError) {
      setError(
        signOutError instanceof Error
          ? signOutError.message
          : "로그아웃하지 못했어요. 잠시 뒤 다시 눌러 주세요.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex items-center">
      <ConfirmButton
        ask={state.mode === "demo"}
        title="데모에서 로그아웃할까요?"
        message={`${DEMO_PRIVACY_STORAGE} ${DEMO_PRIVACY_DISPOSAL} 계속 쓰려면 이메일로 시작해 주세요.`}
        confirmLabel="로그아웃"
        onConfirm={() => void handleSignOut()}
        disabled={submitting}
        className={
          className ??
          "min-h-11 whitespace-nowrap text-xs font-medium text-body hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
        }
      >
        {submitting ? (
          "처리 중"
        ) : label ? (
          label
        ) : (
          <>
            <span className="sm:hidden">나가기</span>
            <span className="hidden sm:inline">로그아웃</span>
          </>
        )}
      </ConfirmButton>
      {error && (
        <span role="alert" className="sr-only">
          {error}
        </span>
      )}
    </div>
  );
}
