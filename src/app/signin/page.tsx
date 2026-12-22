import SignInPage from "@/components/auth/SignInPage";

import { demoSignInEnabled } from "@/lib/session";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Settled | Sign In",
};

export default function SignIn({ searchParams }: { searchParams: { from?: string } }) {
  return <SignInPage demo={demoSignInEnabled()} from={searchParams.from} />;
}
