import { useMutation } from "@tanstack/react-query";
import React from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ActionButton } from "zudoku/ui/ActionButton.js";
import { Alert, AlertDescription, AlertTitle } from "zudoku/ui/Alert.js";
import { Button, type ButtonProps } from "zudoku/ui/Button.js";
import {
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "zudoku/ui/Card.js";
import { Input } from "zudoku/ui/Input.js";
import { Separator } from "zudoku/ui/Separator.js";
import type { CaptchaConfig } from "../../../config/validators/ZudokuConfig.js";
import {
  Form,
  FormControl,
  FormItem,
  FormLabel,
  FormMessage,
} from "../../ui/Form.js";
import { cn } from "../../util/cn.js";
import { redirectAfterAuth } from "../utils/redirectAfterAuth.js";
import { getRelativeRedirectUrl } from "../utils/relativeRedirectUrl.js";
import { AuthCard } from "./AuthCard.js";
import { useCaptcha } from "./Captcha.js";
import AppleIcon from "./icons/Apple.js";
import FacebookIcon from "./icons/Facebook.js";
import GithubIcon from "./icons/Github.js";
import GoogleIcon from "./icons/Google.js";
import MicrosoftIcon from "./icons/Microsoft.js";
import XIcon from "./icons/X.js";

export const AUTH_PROVIDER_NAMES: Record<AuthProviderId, string> = {
  google: "Google",
  github: "GitHub",
  facebook: "Facebook",
  twitter: "X",
  x: "X",
  microsoft: "Microsoft",
  apple: "Apple",
  yahoo: "Yahoo",
};

export type AuthProviderId = keyof typeof ProviderIcons;

const ProviderIcons = {
  google: GoogleIcon,
  github: GithubIcon,
  facebook: FacebookIcon,
  twitter: XIcon,
  x: XIcon,
  apple: AppleIcon,
  microsoft: MicrosoftIcon,
  yahoo: React.Fragment,
} as const;

const isValidAuthProviderId = (
  provider: string,
): provider is AuthProviderId => {
  return provider in ProviderIcons;
};

const isAuthProviderIdArray = (
  providers: string[],
): providers is AuthProviderId[] => {
  return providers.every(isValidAuthProviderId);
};

const AuthProviderButton = ({
  providerId,
  onClick,
  ...buttonProps
}: { providerId: AuthProviderId; onClick?: () => void } & ButtonProps) => {
  const IconRenderer = ProviderIcons[providerId];
  return (
    <Button
      variant="outline"
      className="gap-2"
      onClick={onClick}
      {...buttonProps}
    >
      <IconRenderer className="w-4 h-4 fill-foreground" />
      {AUTH_PROVIDER_NAMES[providerId]}
    </Button>
  );
};

type FormFields = {
  email: string;
  password: string;
};

const EmailPasswordForm = ({
  form,
  onSubmit,
  submitLabel,
  isPending,
  captcha,
}: {
  form: ReturnType<typeof useForm<FormFields>>;
  onSubmit: (data: FormFields) => void;
  submitLabel: string;
  isPending: boolean;
  captcha: ReturnType<typeof useCaptcha>;
}) => {
  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className="flex flex-col gap-2"
      >
        <FormItem>
          <FormLabel>E-Mail</FormLabel>
          <FormControl>
            <Input placeholder="Email" {...form.register("email")} />
          </FormControl>
          <FormMessage />
        </FormItem>
        <FormItem>
          <FormLabel>Password</FormLabel>
          <FormControl>
            <Input
              placeholder="Password"
              {...form.register("password")}
              type="password"
            />
          </FormControl>
          <FormMessage />
        </FormItem>
        {captcha.widget}
        <ActionButton
          type="submit"
          isPending={isPending}
          disabled={isPending || !captcha.isReady}
        >
          {submitLabel}
        </ActionButton>
      </form>
    </Form>
  );
};

export const ZudokuSignInUi = ({
  providers,
  onOAuthSignIn,
  onUsernamePasswordSignIn,
  enableUsernamePassword,
  enableEmailLink,
  disableSignUp = false,
  captcha: captchaConfig,
}: {
  providers: string[];
  enableUsernamePassword: boolean;
  enableEmailLink?: boolean;
  disableSignUp?: boolean;
  captcha?: CaptchaConfig;
  onOAuthSignIn: (providerId: string) => Promise<void>;
  onUsernamePasswordSignIn: (
    email: string,
    password: string,
    captchaToken?: string,
  ) => Promise<void>;
}) => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirectTo = searchParams.get("redirectTo");

  const relativeRedirectTo = getRelativeRedirectUrl(redirectTo);

  const invalidProviders = providers.filter(
    (provider) => !isValidAuthProviderId(provider),
  );

  if (invalidProviders.length > 0) {
    throw new Error(
      `Unsupported auth provider: ${invalidProviders.join(", ")}`,
    );
  }

  if (!isAuthProviderIdArray(providers)) {
    throw new Error(`Unsupported auth provider: ${providers.join(", ")}`);
  }

  const captcha = useCaptcha(captchaConfig);
  const signInUsernameMutation = useMutation({
    mutationFn: ({ email, password }: FormFields) =>
      onUsernamePasswordSignIn(email, password, captcha.token),
    onSuccess: () => {
      void redirectAfterAuth(navigate, relativeRedirectTo);
    },
    onSettled: captcha.reset,
  });
  const signInByProviderMutation = useMutation({
    mutationFn: ({ providerId }: { providerId: string }) =>
      onOAuthSignIn(providerId),
    onSuccess: () => {
      void redirectAfterAuth(navigate, relativeRedirectTo);
    },
  });
  const form = useForm<FormFields>({
    defaultValues: {
      email: "",
      password: "",
    },
  });

  const pending =
    signInUsernameMutation.isPending || signInByProviderMutation.isPending;

  const error = signInUsernameMutation.error ?? signInByProviderMutation.error;

  const hasEmailMethod = enableUsernamePassword || enableEmailLink;

  return (
    <AuthCard>
      <CardHeader>
        <CardTitle>Sign in</CardTitle>
        <CardDescription>Sign in to your account to continue.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {error && (
          <Alert variant="destructive">
            <AlertTitle>Error</AlertTitle>
            <AlertDescription>{error?.message}</AlertDescription>
          </Alert>
        )}
        {enableUsernamePassword && (
          <>
            <EmailPasswordForm
              form={form}
              onSubmit={(data) =>
                void signInUsernameMutation.mutate({
                  email: data.email,
                  password: data.password,
                })
              }
              submitLabel="Sign in"
              isPending={pending}
              captcha={captcha}
            />
            <Link
              to="/reset-password"
              className="text-sm text-muted-foreground text-right -mt-2"
            >
              Forgot password?
            </Link>
          </>
        )}
        {hasEmailMethod && providers.length > 0 && (
          <ProviderSeparator providers={providers} />
        )}
        {providers.length > 0 && (
          <ProviderButtons
            providers={providers}
            onClick={(providerId) =>
              signInByProviderMutation.mutate({ providerId })
            }
          />
        )}
        <div className="flex flex-col gap-1">
          {enableEmailLink && (
            <Link
              to={
                redirectTo
                  ? `/signin/email-link?redirectTo=${encodeURIComponent(redirectTo)}`
                  : "/signin/email-link"
              }
              className="text-sm text-muted-foreground"
            >
              Sign in with email link
            </Link>
          )}
          {!disableSignUp && (
            <Link to="/signup" className="text-sm text-muted-foreground">
              Don't have an account? Sign up.
            </Link>
          )}
        </div>
      </CardContent>
    </AuthCard>
  );
};

export const ZudokuSignUpDisabledUi = () => {
  return (
    <AuthCard>
      <CardHeader>
        <CardTitle>Sign up</CardTitle>
        <CardDescription>Sign ups are not currently available.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Alert>
          <AlertTitle>Invitation required</AlertTitle>
          <AlertDescription>
            New accounts are by invitation only. If you already have an account,
            you can sign in below.
          </AlertDescription>
        </Alert>
        <Link to="/signin">
          <Button variant="outline" className="w-full">
            Back to sign in
          </Button>
        </Link>
      </CardContent>
    </AuthCard>
  );
};

export const ZudokuSignUpUi = ({
  providers,
  enableUsernamePassword,
  enableEmailLink,
  onOAuthSignUp,
  onUsernamePasswordSignUp,
  captcha: captchaConfig,
}: {
  providers: string[];
  enableUsernamePassword: boolean;
  enableEmailLink?: boolean;
  captcha?: CaptchaConfig;
  onOAuthSignUp: (providerId: string) => Promise<void>;
  onUsernamePasswordSignUp: (
    email: string,
    password: string,
    captchaToken?: string,
  ) => Promise<void>;
}) => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirectTo = searchParams.get("redirectTo");

  const relativeRedirectTo = getRelativeRedirectUrl(redirectTo);

  if (!isAuthProviderIdArray(providers)) {
    throw new Error("Invalid auth provider IDs");
  }

  const captcha = useCaptcha(captchaConfig);
  const signUpUsernameMutation = useMutation({
    mutationFn: async ({ email, password }: FormFields) => {
      await onUsernamePasswordSignUp(email, password, captcha.token);
    },
    onSuccess: () => {
      void redirectAfterAuth(navigate, relativeRedirectTo);
    },
    onSettled: captcha.reset,
  });

  const signUpByProviderMutation = useMutation({
    mutationFn: async ({ providerId }: { providerId: string }) => {
      await onOAuthSignUp(providerId);
    },
    onSuccess: () => {
      void redirectAfterAuth(navigate, relativeRedirectTo);
    },
  });

  const form = useForm<FormFields>({
    defaultValues: {
      email: "",
      password: "",
    },
  });

  const pending =
    signUpUsernameMutation.isPending || signUpByProviderMutation.isPending;

  const error = signUpUsernameMutation.error ?? signUpByProviderMutation.error;

  const hasEmailMethod = enableUsernamePassword || enableEmailLink;

  return (
    <AuthCard>
      <CardHeader>
        <CardTitle>Sign up</CardTitle>
        <CardDescription>Sign up to your account to continue.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {error && (
          <Alert variant="destructive">
            <AlertTitle>Error</AlertTitle>
            <AlertDescription>{error?.message}</AlertDescription>
          </Alert>
        )}

        {enableUsernamePassword && (
          <EmailPasswordForm
            form={form}
            onSubmit={(data) =>
              void signUpUsernameMutation.mutate({
                email: data.email,
                password: data.password,
              })
            }
            submitLabel="Sign up"
            isPending={pending}
            captcha={captcha}
          />
        )}
        {hasEmailMethod && providers.length > 0 && (
          <ProviderSeparator providers={providers} />
        )}
        {providers.length > 0 && (
          <ProviderButtons
            providers={providers}
            onClick={(providerId) =>
              signUpByProviderMutation.mutate({ providerId })
            }
          />
        )}
        <div className="flex flex-col gap-1">
          {enableEmailLink && (
            <Link
              to={
                redirectTo
                  ? `/signin/email-link?redirectTo=${encodeURIComponent(redirectTo)}`
                  : "/signin/email-link"
              }
              className="text-sm text-muted-foreground"
            >
              Sign in with email link
            </Link>
          )}
          <Link to="/signin" className="text-sm text-muted-foreground">
            Already have an account? Sign in.
          </Link>
        </div>
      </CardContent>
    </AuthCard>
  );
};

const ProviderButtons = ({
  providers,
  onClick,
}: {
  providers: AuthProviderId[];
  onClick: (providerId: string) => void;
}) => {
  return (
    <div
      className={cn(
        "grid grid-cols-2 gap-2",
        providers.length % 2 === 0 ? "grid-cols-2" : "grid-cols-1",
      )}
    >
      {providers.map((provider) => (
        <AuthProviderButton
          key={provider}
          providerId={provider}
          onClick={() => onClick(provider)}
        />
      ))}
    </div>
  );
};

const ProviderSeparator = ({ providers }: { providers: AuthProviderId[] }) => {
  return (
    providers.length > 0 && (
      <Separator className="my-3 relative">
        <span className="bg-card text-muted-foreground text-sm px-2 absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
          or continue with
        </span>
      </Separator>
    )
  );
};

export const ZudokuPasswordResetUi = ({
  onPasswordReset,
  captcha: captchaConfig,
}: {
  onPasswordReset: (email: string, captchaToken?: string) => Promise<void>;
  captcha?: CaptchaConfig;
}) => {
  const [isSubmitted, setIsSubmitted] = React.useState(false);

  const captcha = useCaptcha(captchaConfig);
  const passwordResetMutation = useMutation({
    mutationFn: async ({ email }: { email: string }) => {
      await onPasswordReset(email, captcha.token);
    },
    onSuccess: () => {
      setIsSubmitted(true);
    },
    onSettled: captcha.reset,
  });

  const form = useForm<{ email: string }>({
    defaultValues: {
      email: "",
    },
  });

  const error = passwordResetMutation.error;

  return (
    <AuthCard>
      <CardHeader>
        <CardTitle>Reset password</CardTitle>
        <CardDescription>
          {isSubmitted
            ? "Check your email for a password reset link."
            : "Enter your email address and we'll send you a link to reset your password."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {error && (
          <Alert variant="destructive">
            <AlertTitle>Error</AlertTitle>
            <AlertDescription>{error?.message}</AlertDescription>
          </Alert>
        )}
        {isSubmitted ? (
          <div className="flex flex-col gap-4">
            <Alert>
              <AlertTitle>Email sent</AlertTitle>
              <AlertDescription>
                If an account exists with that email address, you will receive a
                password reset link shortly.
              </AlertDescription>
            </Alert>
            <Link to="/signin">
              <Button variant="outline" className="w-full">
                Back to sign in
              </Button>
            </Link>
          </div>
        ) : (
          <>
            <Form {...form}>
              <form
                onSubmit={form.handleSubmit((data) =>
                  passwordResetMutation.mutate({ email: data.email }),
                )}
                className="flex flex-col gap-2"
              >
                <FormItem>
                  <FormLabel>Email</FormLabel>
                  <FormControl>
                    <Input
                      placeholder="you@example.com"
                      {...form.register("email")}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
                {captcha.widget}
                <ActionButton
                  type="submit"
                  isPending={passwordResetMutation.isPending}
                  disabled={passwordResetMutation.isPending || !captcha.isReady}
                >
                  Reset password
                </ActionButton>
              </form>
            </Form>
            <Link to="/signin" className="text-sm text-muted-foreground">
              Sign in
            </Link>
          </>
        )}
      </CardContent>
    </AuthCard>
  );
};

export const ZudokuPasswordUpdateUi = ({
  onPasswordUpdate,
}: {
  onPasswordUpdate: (password: string) => Promise<void>;
}) => {
  const [isSubmitted, setIsSubmitted] = React.useState(false);

  const passwordUpdateMutation = useMutation({
    mutationFn: async ({ password }: { password: string }) => {
      await onPasswordUpdate(password);
    },
    onSuccess: () => {
      setIsSubmitted(true);
    },
  });

  const form = useForm<{ password: string; confirmPassword: string }>({
    defaultValues: {
      password: "",
      confirmPassword: "",
    },
  });

  const error = passwordUpdateMutation.error;

  const onSubmit = (data: { password: string; confirmPassword: string }) => {
    if (data.password !== data.confirmPassword) {
      form.setError("confirmPassword", {
        message: "Passwords do not match",
      });
      return;
    }
    passwordUpdateMutation.mutate({ password: data.password });
  };

  return (
    <AuthCard>
      <CardHeader>
        <CardTitle>Set new password</CardTitle>
        <CardDescription>
          {isSubmitted
            ? "Your password has been updated successfully."
            : "Enter your new password below."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {error && (
          <Alert variant="destructive">
            <AlertTitle>Error</AlertTitle>
            <AlertDescription>{error?.message}</AlertDescription>
          </Alert>
        )}
        {isSubmitted ? (
          <div className="flex flex-col gap-4">
            <Alert>
              <AlertTitle>Password updated</AlertTitle>
              <AlertDescription>
                Your password has been successfully updated. You can now sign in
                with your new password.
              </AlertDescription>
            </Alert>
            <Link to="/signin">
              <Button variant="outline" className="w-full">
                Sign in
              </Button>
            </Link>
          </div>
        ) : (
          <Form {...form}>
            <form
              onSubmit={form.handleSubmit(onSubmit)}
              className="flex flex-col gap-2"
            >
              <FormItem>
                <FormLabel>New password</FormLabel>
                <FormControl>
                  <Input
                    type="password"
                    placeholder="Enter new password"
                    {...form.register("password")}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
              <FormItem>
                <FormLabel>Confirm password</FormLabel>
                <FormControl>
                  <Input
                    type="password"
                    placeholder="Confirm new password"
                    {...form.register("confirmPassword")}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
              <ActionButton
                type="submit"
                isPending={passwordUpdateMutation.isPending}
              >
                Update password
              </ActionButton>
            </form>
          </Form>
        )}
      </CardContent>
    </AuthCard>
  );
};
