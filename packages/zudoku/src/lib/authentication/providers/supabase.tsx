import {
  createClient,
  type Provider,
  type Session,
  type SupabaseClient,
} from "@supabase/supabase-js";
import type { SupabaseAuthenticationConfig } from "../../../config/config.js";
import { ZudokuError } from "../../util/invariant.js";
import { joinUrl } from "../../util/joinUrl.js";
import type {
  AuthActionContext,
  AuthActionOptions,
  AuthenticationPlugin,
  AuthenticationProviderInitializer,
  VerifyAccessTokenResult,
} from "../authentication.js";
import { CoreAuthenticationPlugin } from "../AuthenticationPlugin.js";
import { SignOut } from "../components/SignOut.js";
import { AuthorizationError } from "../errors.js";
import { type UserProfile, useAuthState } from "../state.js";
import { EmailVerificationUi } from "../ui/EmailVerificationUi.js";
import {
  ZudokuPasswordResetUi,
  ZudokuPasswordUpdateUi,
  ZudokuSignInUi,
  ZudokuSignUpDisabledUi,
  ZudokuSignUpUi,
} from "../ui/ZudokuAuthUi.js";
import { getRelativeRedirectUrl } from "../utils/relativeRedirectUrl.js";
import { redirectToSignUpUrl } from "./util.js";

export type SupabaseProviderData = {
  type: "supabase";
  session: Session;
  accessToken: string;
  refreshToken?: string;
};

declare module "../state.js" {
  interface ProviderDataRegistry {
    supabase: SupabaseProviderData;
  }
}

class SupabaseAuthenticationProvider
  extends CoreAuthenticationPlugin
  implements AuthenticationPlugin
{
  private readonly client: SupabaseClient;
  private readonly config: SupabaseAuthenticationConfig;
  private readonly providers: string[];
  private readonly enableUsernamePassword: boolean;
  public readonly disableSignUp: boolean;
  private readonly signUpConfig?: SupabaseAuthenticationConfig["signUp"];

  constructor(config: SupabaseAuthenticationConfig) {
    const { supabaseUrl, supabaseKey } = config;
    super();

    this.client = createClient(supabaseUrl, supabaseKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
      },
    });
    this.config = config;

    // Support both 'provider' (deprecated) and 'providers' config
    const configuredProviders = config.provider
      ? [config.provider]
      : (config.providers ?? []);
    this.providers = configuredProviders;
    this.enableUsernamePassword = !config.onlyThirdPartyProviders;
    this.disableSignUp = config.disableSignUp ?? false;
    this.signUpConfig = config.signUp;

    this.client.auth.onAuthStateChange(async (event, session) => {
      if (session && (event === "SIGNED_IN" || event === "TOKEN_REFRESHED")) {
        await this.updateUserState(session);
      } else if (event === "SIGNED_OUT") {
        useAuthState.getState().setLoggedOut();
      }
    });
  }

  private async updateUserState(session: Session) {
    const { user } = session;

    const profile: UserProfile = {
      sub: user.id,
      email: user.email,
      name: user.user_metadata.full_name || user.user_metadata.name,
      emailVerified: user.email_confirmed_at != null,
      pictureUrl: user.user_metadata.avatar_url,
    };

    useAuthState.getState().setLoggedIn({
      profile,
      providerData: {
        type: "supabase",
        session,
        accessToken: session.access_token,
        refreshToken: session.refresh_token,
      },
    });
  }

  async getAccessToken(): Promise<string> {
    const { data, error } = await this.client.auth.getSession();

    if (error || !data.session) {
      throw new AuthorizationError("User is not authenticated");
    }

    return data.session.access_token;
  }

  async verifyAccessToken(token: string): Promise<VerifyAccessTokenResult> {
    const { data, error } = await this.client.auth.getUser(token);
    if (error || !data.user) return undefined;
    const user = data.user;
    return {
      profile: {
        sub: user.id,
        email: user.email,
        name: user.user_metadata.full_name || user.user_metadata.name,
        emailVerified: user.email_confirmed_at != null,
        pictureUrl: user.user_metadata.avatar_url,
      },
    };
  }

  async signRequest(request: Request): Promise<Request> {
    const accessToken = await this.getAccessToken();
    request.headers.set("Authorization", `Bearer ${accessToken}`);
    return request;
  }

  signUp = async (
    { navigate }: AuthActionContext,
    { redirectTo, replace = false }: AuthActionOptions = {},
  ) => {
    if (this.signUpConfig) {
      redirectToSignUpUrl(this.signUpConfig.url, navigate, replace);
      return;
    }
    const target = this.config.redirectToAfterSignUp ?? redirectTo;
    void navigate(
      target ? `/signup?redirectTo=${encodeURIComponent(target)}` : `/signup`,
    );
  };

  signIn = async (
    { navigate }: AuthActionContext,
    { redirectTo }: AuthActionOptions,
  ) => {
    const target = this.config.redirectToAfterSignIn ?? redirectTo;
    void navigate(
      target ? `/signin?redirectTo=${encodeURIComponent(target)}` : `/signin`,
    );
  };

  requestEmailVerification = async (
    { navigate }: AuthActionContext,
    { redirectTo }: AuthActionOptions,
  ) => {
    const {
      data: { user },
    } = await this.client.auth.getUser();
    if (!user || !user.email) {
      throw new ZudokuError("User is not authenticated", {
        title: "User not authenticated",
      });
    }

    // With captcha enabled, resending needs a token, so the user resends from
    // the verification page where the widget is shown.
    if (!this.config.captcha) {
      const { error } = await this.client.auth.resend({
        type: "signup",
        email: user.email,
      });
      if (error) {
        throw Error(getSupabaseErrorMessage(error), { cause: error });
      }
    }

    void navigate(
      redirectTo
        ? `/verify-email?redirectTo=${encodeURIComponent(redirectTo)}`
        : `/verify-email`,
    );
  };

  private onUsernamePasswordSignIn = async (
    email: string,
    password: string,
    captchaToken?: string,
  ) => {
    useAuthState.setState({ isPending: true });
    const { data, error } = await this.client.auth.signInWithPassword({
      email,
      password,
      options: { captchaToken },
    });
    useAuthState.setState({ isPending: false });
    if (error) {
      throw Error(getSupabaseErrorMessage(error), { cause: error });
    }
    // Set state synchronously (triggering the cookie sync) instead of waiting on
    // the async onAuthStateChange listener, so a post-login redirect can await
    // it. Mirrors sign-up below.
    if (data.session) {
      await this.updateUserState(data.session);
    }
  };

  private onUsernamePasswordSignUp = async (
    email: string,
    password: string,
    captchaToken?: string,
  ) => {
    useAuthState.setState({ isPending: true });
    const { data, error } = await this.client.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: joinUrl(
          window.location.origin,
          this.config.basePath,
          "/verify-email",
        ),
        captchaToken,
      },
    });
    useAuthState.setState({ isPending: false });
    if (error) {
      throw new Error(getSupabaseErrorMessage(error), { cause: error });
    }

    // If user exists and is confirmed, update state
    if (data.user && data.session) {
      const profile: UserProfile = {
        sub: data.user.id,
        email: data.user.email,
        name: data.user.user_metadata.full_name || data.user.user_metadata.name,
        emailVerified: data.user.email_confirmed_at != null,
        pictureUrl: data.user.user_metadata.avatar_url,
      };

      useAuthState.getState().setLoggedIn({
        profile,
        providerData: {
          type: "supabase",
          session: data.session,
          accessToken: data.session.access_token,
          refreshToken: data.session.refresh_token,
        },
      });
    }
  };

  // Absolute URL Supabase sends the user back to after OAuth. The configured
  // value wins, then the page's `redirectTo` (set by signIn/signUp), limited to
  // this origin so it can't become an open redirect.
  private getOAuthRedirectUrl(configured?: string) {
    if (configured && URL.canParse(configured)) return configured;

    const redirectTo =
      configured ??
      getRelativeRedirectUrl(
        new URLSearchParams(window.location.search).get("redirectTo"),
      );
    const base = joinUrl(window.location.origin, this.config.basePath);
    const url = URL.canParse(redirectTo)
      ? new URL(redirectTo)
      : new URL(joinUrl(base, redirectTo));

    return url.origin === window.location.origin ? url.toString() : base;
  }

  private onOAuthSignIn = (providerId: string) =>
    this.startOAuth(providerId, this.config.redirectToAfterSignIn);

  private onOAuthSignUp = (providerId: string) =>
    this.startOAuth(providerId, this.config.redirectToAfterSignUp);

  private startOAuth = async (providerId: string, configured?: string) => {
    useAuthState.setState({ isPending: true });
    const { error } = await this.client.auth.signInWithOAuth({
      provider: providerId as Provider,
      options: { redirectTo: this.getOAuthRedirectUrl(configured) },
    });
    if (error) {
      useAuthState.setState({ isPending: false });
      throw new AuthorizationError(error.message);
    }
    // Note: OAuth sign-in redirects the page, so isPending stays true
  };

  private onPasswordReset = async (email: string, captchaToken?: string) => {
    const { error } = await this.client.auth.resetPasswordForEmail(email, {
      redirectTo: joinUrl(
        window.location.origin,
        this.config.basePath,
        "/update-password",
      ),
      captchaToken,
    });
    if (error) {
      throw Error(getSupabaseErrorMessage(error), { cause: error });
    }
  };

  private onPasswordUpdate = async (password: string) => {
    const { error } = await this.client.auth.updateUser({ password });
    if (error) {
      throw Error(getSupabaseErrorMessage(error), { cause: error });
    }
  };

  private onResendVerification = async (captchaToken?: string) => {
    const {
      data: { user },
    } = await this.client.auth.getUser();
    if (!user || !user.email) {
      throw new ZudokuError("User is not authenticated", {
        title: "User not authenticated",
      });
    }
    const { error } = await this.client.auth.resend({
      type: "signup",
      email: user.email,
      options: { captchaToken },
    });
    if (error) {
      throw Error(getSupabaseErrorMessage(error), { cause: error });
    }
  };

  private onCheckVerification = async (): Promise<boolean> => {
    const { data, error } = await this.client.auth.getUser();
    if (error || !data.user) {
      return false;
    }

    const isVerified = data.user.email_confirmed_at != null;

    if (isVerified) {
      // Refresh the session to get updated token with verified email
      await this.client.auth.refreshSession();
      const { data: sessionData } = await this.client.auth.getSession();
      if (sessionData.session) {
        await this.updateUserState(sessionData.session);
      }
    }

    return isVerified;
  };

  getRoutes = () => {
    return [
      {
        path: "/verify-email",
        element: (
          <EmailVerificationUi
            onResendVerification={this.onResendVerification}
            onCheckVerification={this.onCheckVerification}
            captcha={this.config.captcha}
          />
        ),
      },
      {
        path: "/reset-password",
        element: (
          <ZudokuPasswordResetUi
            onPasswordReset={this.onPasswordReset}
            captcha={this.config.captcha}
          />
        ),
      },
      {
        path: "/update-password",
        element: (
          <ZudokuPasswordUpdateUi onPasswordUpdate={this.onPasswordUpdate} />
        ),
      },
      {
        path: "/signin",
        element: (
          <ZudokuSignInUi
            providers={this.providers}
            enableUsernamePassword={this.enableUsernamePassword}
            disableSignUp={this.disableSignUp}
            captcha={this.config.captcha}
            onOAuthSignIn={this.onOAuthSignIn}
            onUsernamePasswordSignIn={this.onUsernamePasswordSignIn}
          />
        ),
      },
      {
        path: "/signup",
        element: this.disableSignUp ? (
          <ZudokuSignUpDisabledUi />
        ) : (
          <ZudokuSignUpUi
            providers={this.providers}
            enableUsernamePassword={this.enableUsernamePassword}
            captcha={this.config.captcha}
            onOAuthSignUp={this.onOAuthSignUp}
            onUsernamePasswordSignUp={this.onUsernamePasswordSignUp}
          />
        ),
      },
      {
        path: "/signout",
        element: <SignOut />,
      },
    ];
  };

  signOut = async ({ navigate }: AuthActionContext) => {
    const { error } = await this.client.auth.signOut({ scope: "local" });
    if (error) {
      // biome-ignore lint/suspicious: Logging is better than not doing anything
      console.error("Error signing out", error);
    }
    useAuthState.getState().setLoggedOut();

    void navigate(this.config.redirectToAfterSignOut ?? "/", { replace: true });
  };

  onPageLoad = async () => {
    const { data, error } = await this.client.auth.getSession();

    if (!error && data.session) {
      await this.updateUserState(data.session);
    }
  };
}

const supabaseAuth: AuthenticationProviderInitializer<
  SupabaseAuthenticationConfig
> = (options) => new SupabaseAuthenticationProvider(options);

export default supabaseAuth;

const getSupabaseErrorMessage = (error: unknown): string => {
  if (!(error instanceof Error)) {
    return "An unexpected error occurred. Please try again.";
  }

  const errorMessage = error.message;

  // Map common Supabase error messages to user-friendly messages
  if (errorMessage.includes("Invalid login credentials")) {
    return "The email and password you entered don't match.";
  }
  if (errorMessage.includes("Email not confirmed")) {
    return "Please verify your email address before signing in.";
  }
  if (errorMessage.includes("User already registered")) {
    return "The email address is already used by another account.";
  }
  if (errorMessage.includes("Invalid email")) {
    return "That email address isn't correct.";
  }
  if (errorMessage.includes("Email rate limit exceeded")) {
    return "Too many requests. Please wait a moment and try again.";
  }
  if (errorMessage.includes("For security purposes")) {
    return "For security purposes, please wait a moment before trying again.";
  }
  if (errorMessage.includes("Unable to validate email address")) {
    return "Unable to validate email address. Please check and try again.";
  }
  if (errorMessage.includes("Signups not allowed")) {
    return "Sign ups are not allowed at this time.";
  }
  if (errorMessage.includes("User not found")) {
    return "That email address doesn't match an existing account.";
  }
  if (errorMessage.toLowerCase().includes("captcha")) {
    return "Captcha verification failed. Please complete the challenge and try again.";
  }
  if (errorMessage.includes("New password should be different")) {
    return "Your new password must be different from your current password.";
  }

  // Return the original message if no mapping found
  return (
    errorMessage || "An error occurred during authentication. Please try again."
  );
};
