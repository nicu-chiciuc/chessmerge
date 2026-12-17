"use client";

import { useAuthActions } from "@convex-dev/auth/react";
import { useNavigate } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { api } from "../convex/_generated/api";
import {
  isValidPublicName,
  PUBLIC_NAME_HTML_PATTERN,
  PUBLIC_NAME_MAX_LENGTH,
  PUBLIC_NAME_MIN_LENGTH,
  trimPublicName,
} from "../lib/publicName";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

type CredentialsFlow = "signIn" | "signUp";
type AuthStep =
  | "credentials"
  | "verifyEmail"
  | "requestReset"
  | "resetPassword";

/** What the emailed code completes. Convex Auth asks for the same browser. */
type PendingEmail = { email: string; browserSecret: string; username: string };

// Accounts from before Convex Auth 2 can have a password of 8 characters.
const PASSWORD_MIN_LENGTH = 8;
const NEW_PASSWORD_MIN_LENGTH = 10;
const NEW_PASSWORD_HINT = `At least ${NEW_PASSWORD_MIN_LENGTH} characters`;
const USERNAME_REQUIREMENTS =
  "Username must be 4 to 24 characters and use only letters, numbers, underscores, or hyphens.";

export function SignInForm() {
  const { setSession } = useAuthActions();
  const signIn = useMutation(api.auth.signInWithEmailPassword);
  const startSignUp = useMutation(api.authFlows.startSignUp);
  const completeSignUp = useMutation(api.authFlows.completeSignUp);
  const startReset = useMutation(api.auth.startPasswordRecovery);
  const completeReset = useMutation(api.authFlows.completePasswordReset);
  const navigate = useNavigate();
  const [flow, setFlow] = useState<CredentialsFlow>("signIn");
  const [step, setStep] = useState<AuthStep>("credentials");
  const [pending, setPending] = useState<PendingEmail>({
    email: "",
    browserSecret: "",
    username: "",
  });
  const [submitting, setSubmitting] = useState(false);

  const showStep = (nextStep: AuthStep) => {
    setSubmitting(false);
    setStep(nextStep);
  };

  const showCredentials = () => {
    setFlow("signIn");
    showStep("credentials");
  };

  const handleCredentials = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);

    const formData = new FormData(event.currentTarget);
    const email = formValue(formData, "email").trim();
    const password = formValue(formData, "password");
    const confirmPassword = formValue(formData, "confirmPassword");
    const username = trimPublicName(formValue(formData, "username"));

    if (flow === "signUp" && !isValidPublicName(username)) {
      toast.error(USERNAME_REQUIREMENTS);
      setSubmitting(false);
      return;
    }

    if (flow === "signUp" && password !== confirmPassword) {
      toast.error("Passwords do not match.");
      setSubmitting(false);
      return;
    }

    try {
      if (flow === "signUp") {
        const result = await startSignUp({ email, password, username });
        if (result.status === "error") {
          toast.error(errorMessage(result.error));
          setSubmitting(false);
          return;
        }
        setPending({ email, browserSecret: result.browserSecret, username });
        showStep("verifyEmail");
        return;
      }

      const result = await signIn({ email, password });
      if (result.status === "error") {
        toast.error(errorMessage(result.userError.error));
        setSubmitting(false);
        return;
      }
      await setSession(result.tokens);
      void navigate({ to: "/" });
    } catch {
      toast.error(
        flow === "signIn"
          ? "Could not sign in. Try again."
          : "Could not create the account. Try again.",
      );
      setSubmitting(false);
    }
  };

  const handleEmailVerification = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);

    const code = formValue(new FormData(event.currentTarget), "code");

    try {
      const result = await completeSignUp({ ...pending, code });
      if (result.status === "error") {
        toast.error(errorMessage(result.error));
        setSubmitting(false);
        return;
      }
      await setSession(result.tokens);
      toast.success("Email verified. You are signed in.");
      void navigate({ to: "/" });
    } catch {
      toast.error("Could not verify the email. Try again.");
      setSubmitting(false);
    }
  };

  const handleResetRequest = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);

    const email = formValue(new FormData(event.currentTarget), "email").trim();

    try {
      const result = await startReset({ email });
      if (!result.success) {
        toast.error(errorMessage(result.userError.error));
        setSubmitting(false);
        return;
      }
      setPending({ email, browserSecret: result.browserSecret, username: "" });
      showStep("resetPassword");
    } catch {
      toast.error("Could not send a reset code. Try again.");
      setSubmitting(false);
    }
  };

  const handlePasswordReset = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);

    const formData = new FormData(event.currentTarget);
    const newPassword = formValue(formData, "newPassword");

    if (newPassword !== formValue(formData, "confirmPassword")) {
      toast.error("Passwords do not match.");
      setSubmitting(false);
      return;
    }

    try {
      const result = await completeReset({
        email: pending.email,
        browserSecret: pending.browserSecret,
        code: formValue(formData, "code"),
        newPassword,
      });
      if (result.status === "error") {
        toast.error(errorMessage(result.error));
        setSubmitting(false);
        return;
      }
      await setSession(result.tokens);
      toast.success("Password updated. You are signed in.");
      void navigate({ to: "/" });
    } catch {
      toast.error("Could not update the password. Try again.");
      setSubmitting(false);
    }
  };

  return (
    <div className="w-full max-w-md mx-auto">
      <Card className="shadow-lg">
        <CardHeader className="space-y-1">
          <CardTitle className="text-2xl font-bold text-center">
            {titleForStep(step, flow)}
          </CardTitle>
          <CardDescription className="text-center">
            {descriptionForStep(step, flow, pending.email)}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {step === "credentials" && (
            <>
              <form
                key={flow}
                className="space-y-4"
                onSubmit={(event) => void handleCredentials(event)}
              >
                {flow === "signUp" && (
                  <div className="space-y-2">
                    <Label htmlFor="username">Username</Label>
                    <Input
                      id="username"
                      type="text"
                      name="username"
                      placeholder="Public in games"
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                      minLength={PUBLIC_NAME_MIN_LENGTH}
                      maxLength={PUBLIC_NAME_MAX_LENGTH}
                      pattern={PUBLIC_NAME_HTML_PATTERN}
                      title={USERNAME_REQUIREMENTS}
                      aria-describedby="username-requirements"
                      required
                      className="w-full"
                    />
                    <p
                      id="username-requirements"
                      className="text-sm text-muted-foreground"
                    >
                      {USERNAME_REQUIREMENTS}
                    </p>
                  </div>
                )}
                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <Input
                    id="email"
                    type="email"
                    name="email"
                    placeholder="you@example.com"
                    autoComplete="email"
                    required
                    className="w-full"
                  />
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-4">
                    <Label htmlFor="password">Password</Label>
                    {flow === "signIn" && (
                      <Button
                        type="button"
                        variant="link"
                        className="h-auto p-0 text-sm"
                        onClick={() => showStep("requestReset")}
                      >
                        Forgot password?
                      </Button>
                    )}
                  </div>
                  <Input
                    id="password"
                    type="password"
                    name="password"
                    placeholder={
                      flow === "signIn"
                        ? "At least 8 characters"
                        : NEW_PASSWORD_HINT
                    }
                    autoComplete={
                      flow === "signIn" ? "current-password" : "new-password"
                    }
                    minLength={
                      flow === "signIn"
                        ? PASSWORD_MIN_LENGTH
                        : NEW_PASSWORD_MIN_LENGTH
                    }
                    required
                    className="w-full"
                  />
                </div>
                {flow === "signUp" && (
                  <div className="space-y-2">
                    <Label htmlFor="confirmPassword">Confirm password</Label>
                    <Input
                      id="confirmPassword"
                      type="password"
                      name="confirmPassword"
                      placeholder="Enter the password again"
                      autoComplete="new-password"
                      minLength={NEW_PASSWORD_MIN_LENGTH}
                      required
                      className="w-full"
                    />
                    <p className="text-sm text-muted-foreground">
                      We will email you an 8-digit code before you can sign in.
                    </p>
                  </div>
                )}
                <Button
                  type="submit"
                  disabled={submitting}
                  className="w-full"
                  size="lg"
                >
                  {submitting
                    ? flow === "signIn"
                      ? "Signing in..."
                      : "Creating account..."
                    : flow === "signIn"
                      ? "Sign in"
                      : "Create account"}
                </Button>
              </form>

              <div className="text-center text-sm">
                <span className="text-muted-foreground">
                  {flow === "signIn"
                    ? "Do not have an account? "
                    : "Already have an account? "}
                </span>
                <Button
                  type="button"
                  variant="link"
                  className="p-0 h-auto font-medium"
                  disabled={submitting}
                  onClick={() =>
                    setFlow(flow === "signIn" ? "signUp" : "signIn")
                  }
                >
                  {flow === "signIn" ? "Create one" : "Sign in"}
                </Button>
              </div>
            </>
          )}

          {step === "verifyEmail" && (
            <form
              className="space-y-4"
              onSubmit={(event) => void handleEmailVerification(event)}
            >
              <div className="space-y-2">
                <Label htmlFor="verificationCode">Verification code</Label>
                <Input
                  id="verificationCode"
                  name="code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{8}"
                  minLength={8}
                  maxLength={8}
                  placeholder="12345678"
                  required
                  autoFocus
                  className="text-center text-lg tracking-[0.35em]"
                />
              </div>
              <Button
                type="submit"
                disabled={submitting}
                className="w-full"
                size="lg"
              >
                {submitting ? "Verifying..." : "Verify email"}
              </Button>
              <Button
                type="button"
                variant="link"
                className="w-full"
                disabled={submitting}
                onClick={showCredentials}
              >
                Back to sign in
              </Button>
            </form>
          )}

          {step === "requestReset" && (
            <form
              className="space-y-4"
              onSubmit={(event) => void handleResetRequest(event)}
            >
              <div className="space-y-2">
                <Label htmlFor="resetEmail">Email</Label>
                <Input
                  id="resetEmail"
                  type="email"
                  name="email"
                  placeholder="you@example.com"
                  autoComplete="email"
                  required
                  autoFocus
                />
              </div>
              <Button
                type="submit"
                disabled={submitting}
                className="w-full"
                size="lg"
              >
                {submitting ? "Sending..." : "Send reset code"}
              </Button>
              <Button
                type="button"
                variant="link"
                className="w-full"
                disabled={submitting}
                onClick={showCredentials}
              >
                Back to sign in
              </Button>
            </form>
          )}

          {step === "resetPassword" && (
            <form
              className="space-y-4"
              onSubmit={(event) => void handlePasswordReset(event)}
            >
              <div className="space-y-2">
                <Label htmlFor="resetCode">Reset code</Label>
                <Input
                  id="resetCode"
                  name="code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{8}"
                  minLength={8}
                  maxLength={8}
                  placeholder="12345678"
                  required
                  autoFocus
                  className="text-center text-lg tracking-[0.35em]"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="newPassword">New password</Label>
                <Input
                  id="newPassword"
                  name="newPassword"
                  type="password"
                  autoComplete="new-password"
                  minLength={NEW_PASSWORD_MIN_LENGTH}
                  placeholder={NEW_PASSWORD_HINT}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="resetConfirmPassword">Confirm password</Label>
                <Input
                  id="resetConfirmPassword"
                  name="confirmPassword"
                  type="password"
                  autoComplete="new-password"
                  minLength={NEW_PASSWORD_MIN_LENGTH}
                  placeholder="Enter the password again"
                  required
                />
              </div>
              <Button
                type="submit"
                disabled={submitting}
                className="w-full"
                size="lg"
              >
                {submitting ? "Updating..." : "Update password"}
              </Button>
              <Button
                type="button"
                variant="link"
                className="w-full"
                disabled={submitting}
                onClick={() => showStep("requestReset")}
              >
                Request a new code
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function titleForStep(step: AuthStep, flow: CredentialsFlow) {
  if (step === "verifyEmail") return "Check your email";
  if (step === "requestReset") return "Reset your password";
  if (step === "resetPassword") return "Choose a new password";
  return flow === "signIn" ? "Welcome back" : "Create account";
}

function descriptionForStep(
  step: AuthStep,
  flow: CredentialsFlow,
  pendingEmail: string,
) {
  if (step === "verifyEmail") {
    return `Enter the 8-digit code sent to ${pendingEmail}.`;
  }
  if (step === "requestReset") {
    return "We will send an 8-digit reset code to your email.";
  }
  if (step === "resetPassword") {
    return `Enter the code sent to ${pendingEmail} and choose a new password.`;
  }
  return flow === "signIn"
    ? "Enter your email and password to continue."
    : "Create an account, then verify your email.";
}

/** The message for an error code of Convex Auth or convex/authFlows.ts. */
function errorMessage(error: string): string {
  switch (error) {
    case "USER_NOT_FOUND":
    case "EMAIL_NOT_FOUND":
      return "No verified account uses that email. Create an account first.";
    case "INVALID_CREDENTIALS":
      return "Email or password is incorrect.";
    case "EMAIL_TAKEN":
      return "An account already uses that email. Sign in or reset the password.";
    case "USERNAME_TAKEN":
      return "That username is already taken.";
    case "INVALID_EMAIL":
      return "Enter a valid email address.";
    case "INCORRECT_CODE":
    case "INVALID_CHALLENGE":
      return "That code is invalid or expired. Request a new one.";
    case "PASSWORD_TOO_SHORT":
      return "That password is too short.";
    case "PASSWORD_TOO_LONG":
      return "That password is too long.";
    case "PASSWORD_HAS_SURROUNDING_WHITESPACE":
      return "A password cannot start or end with a space.";
    case "PASSWORD_TOO_COMMON":
      return "That password is too common. Choose another one.";
    case "RATE_LIMITED":
      return "Too many attempts. Wait a few minutes and try again.";
    default:
      return "Something went wrong. Try again.";
  }
}

function formValue(formData: FormData, name: string) {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}
