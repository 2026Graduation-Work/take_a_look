import type { Metadata, Viewport } from "next";
import OnboardingProvider from "./components/onboarding-provider";
import { SERVICE_DESCRIPTION, SERVICE_NAME, SERVICE_TAGLINE, SITE_URL } from "@/lib/brand";
// 공식 배포본의 글자 범위별 분할 파일: 화면에 쓰인 글자가 든 조각만 받는다(원본 한 파일 2MB)
import "./fonts/pretendard-dynamic-subset/pretendardvariable-dynamic-subset.css";
import "./globals.css";

// 모바일 브라우저 주소창 색을 페이지 바탕(--color-page)과 맞춘다
export const viewport: Viewport = { themeColor: "#f5f5f7" };

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: SERVICE_NAME, template: `%s - ${SERVICE_NAME}` },
  description: SERVICE_DESCRIPTION,
  applicationName: SERVICE_NAME,
  openGraph: {
    type: "website",
    locale: "ko_KR",
    siteName: SERVICE_NAME,
    title: `${SERVICE_NAME} — ${SERVICE_TAGLINE}`,
    description: SERVICE_DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: `${SERVICE_NAME} — ${SERVICE_TAGLINE}`,
    description: SERVICE_DESCRIPTION,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko" className="h-full">
      <body className="min-h-full">
        <OnboardingProvider>{children}</OnboardingProvider>
      </body>
    </html>
  );
}
