import SignInPage from "@/components/auth/SignInPage";

import { demoSignInEnabled } from "@/lib/session";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Settled | Sign In",
};

export default function SignIn() {
  return <SignInPage demo={demoSignInEnabled()} />;
}
