// @vitest-environment happy-dom
import * as jose from "jose";
import * as oauth from "oauth4webapi";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import { useAuthState } from "../state.js";
import auth0Auth from "./auth0.js";
import {
  OpenIDAuthenticationProvider,
  type OpenIdProviderData,
} from "./openid.js";

const OPAQUE_ACCESS_TOKEN = "opaque-access-token";
const NEW_OPAQUE_ACCESS_TOKEN = "new-opaque-access-token";

vi.mock("oauth4webapi", async (importOriginal) => {
  const actual = await importOriginal<typeof oauth>();
  return {
    ...actual,
    getValidatedIdTokenClaims: vi.fn(),
    discoveryRequest: vi.fn(),
    processDiscoveryResponse: vi.fn(),
    validateAuthResponse: vi.fn(),
    authorizationCodeGrantRequest: vi.fn(),
    processAuthorizationCodeResponse: vi.fn(),
    refreshTokenGrantRequest: vi.fn(),
    processRefreshTokenResponse: vi.fn(),
    userInfoRequest: vi.fn(),
  };
});

vi.mock("jose", async (importOriginal) => {
  const actual = await importOriginal<typeof jose>();
  return { ...actual, createRemoteJWKSet: vi.fn() };
});

const AUTH_SERVER: oauth.AuthorizationServer = {
  issuer: "https://issuer.example.com",
  userinfo_endpoint: "https://issuer.example.com/userinfo",
  jwks_uri: "https://issuer.example.com/jwks",
};

const createProvider = () =>
  new OpenIDAuthenticationProvider({
    type: "openid",
    issuer: "https://issuer.example.com",
    clientId: "test-client",
  });

describe("OpenIDAuthenticationProvider emailVerified", () => {
  let originalLocation: Location;

  beforeEach(() => {
    originalLocation = window.location;
    useAuthState.getState().setLoggedOut();
    vi.mocked(oauth.discoveryRequest).mockResolvedValue(new Response());
    vi.mocked(oauth.processDiscoveryResponse).mockResolvedValue(AUTH_SERVER);
  });

  afterEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  describe("handleCallback", () => {
    const setupCallback = ({
      claimsEmailVerified,
      userInfoEmailVerified,
      customClaims,
    }: {
      claimsEmailVerified?: boolean;
      userInfoEmailVerified?: boolean;
      customClaims?: Record<string, unknown>;
    }) => {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: new URL(
          "http://localhost/oauth/callback?state=test-state&code=test-code",
        ),
      });

      sessionStorage.setItem("oauth-state", "test-state");
      sessionStorage.setItem("code-verifier", "test-verifier");

      vi.mocked(oauth.validateAuthResponse).mockReturnValue(
        new URLSearchParams({ code: "test-code" }),
      );
      vi.mocked(oauth.authorizationCodeGrantRequest).mockResolvedValue(
        new Response(),
      );

      const hasIdToken = claimsEmailVerified !== undefined;
      vi.mocked(oauth.processAuthorizationCodeResponse).mockResolvedValue({
        access_token: OPAQUE_ACCESS_TOKEN,
        token_type: "bearer",
        expires_in: 3600,
        id_token: hasIdToken ? "test-id-token" : undefined,
        refresh_token: "test-refresh-token",
      } as oauth.TokenEndpointResponse);

      if (hasIdToken) {
        vi.mocked(oauth.getValidatedIdTokenClaims).mockReturnValue({
          email_verified: claimsEmailVerified,
          iss: "https://issuer.example.com",
          sub: "user-1",
          aud: "test-client",
          iat: 0,
          exp: 0,
        });
      }

      const userInfo: Record<string, unknown> = {
        sub: "user-1",
        email: "user@example.com",
        name: "Test User",
        picture: "https://example.com/pic.jpg",
        ...customClaims,
      };
      if (userInfoEmailVerified !== undefined) {
        userInfo.email_verified = userInfoEmailVerified;
      }

      vi.mocked(oauth.userInfoRequest).mockImplementation(() =>
        Promise.resolve(Response.json(userInfo)),
      );
    };

    test("emailVerified is true when userInfo has email_verified", async () => {
      const provider = createProvider();
      setupCallback({ userInfoEmailVerified: true });

      await provider.handleCallback();

      expect(useAuthState.getState().profile?.emailVerified).toBe(true);
    });

    test("emailVerified is false when userInfo has email_verified: false despite claims being true", async () => {
      const provider = createProvider();
      setupCallback({
        claimsEmailVerified: true,
        userInfoEmailVerified: false,
      });

      await provider.handleCallback();

      expect(useAuthState.getState().profile?.emailVerified).toBe(false);
    });

    test("emailVerified is true if idToken claims has email_verified", async () => {
      const provider = createProvider();
      setupCallback({ claimsEmailVerified: true });

      await provider.handleCallback();

      // refreshUserProfile uses `userInfo.email_verified ?? false` without
      // claims fallback, so the idToken value is lost
      expect(useAuthState.getState().profile?.emailVerified).toBe(true);
    });

    test("accepts opaque access tokens regardless of configured audience", async () => {
      const provider = new OpenIDAuthenticationProvider({
        type: "openid",
        issuer: "https://issuer.example.com",
        clientId: "test-client",
        audience: "https://api.example.com",
      });
      setupCallback({});

      await expect(provider.handleCallback()).resolves.toBeDefined();

      expect(useAuthState.getState()).toMatchObject({
        isAuthenticated: true,
        providerData: {
          type: "openid",
          accessToken: OPAQUE_ACCESS_TOKEN,
        },
      });
    });

    test("calls UserInfo once per sign-in", async () => {
      const provider = createProvider();
      setupCallback({ userInfoEmailVerified: true });
      vi.mocked(oauth.userInfoRequest).mockClear();

      await provider.handleCallback();

      expect(oauth.userInfoRequest).toHaveBeenCalledTimes(1);
    });

    test("emailVerified defaults to false when absent everywhere", async () => {
      const provider = createProvider();
      setupCallback({});

      await provider.handleCallback();

      expect(useAuthState.getState().profile?.emailVerified).toBe(false);
    });

    test("spreads custom claims from userInfo into profile", async () => {
      const provider = createProvider();
      setupCallback({
        userInfoEmailVerified: true,
        customClaims: {
          resource_access: { api: { roles: ["admin"] } },
          custom_role: "editor",
        },
      });

      await provider.handleCallback();

      const profile = useAuthState.getState().profile;
      expect(profile?.resource_access).toEqual({ api: { roles: ["admin"] } });
      expect(profile?.custom_role).toBe("editor");
      expect(profile?.sub).toBe("user-1");
      expect(profile?.email).toBe("user@example.com");
      expect(profile?.emailVerified).toBe(true);
      expect(profile?.pictureUrl).toBe("https://example.com/pic.jpg");
    });
  });

  describe("refreshUserProfile", () => {
    const setupRefresh = (userInfo: Record<string, unknown>) => {
      const provider = createProvider();

      useAuthState.setState({
        isAuthenticated: true,
        isPending: false,
        profile: {
          sub: "user-1",
          email: "user@example.com",
          emailVerified: false,
          name: "Test",
          pictureUrl: undefined,
        },
        providerData: {
          type: "openid",
          accessToken: OPAQUE_ACCESS_TOKEN,
          expiresOn: new Date(Date.now() + 3600_000),
          tokenType: "bearer",
          claims: undefined,
        } satisfies OpenIdProviderData,
      });

      vi.mocked(oauth.userInfoRequest).mockResolvedValue(
        Response.json(userInfo),
      );

      return provider;
    };

    test("sets emailVerified from userInfo response", async () => {
      const provider = setupRefresh({
        sub: "user-1",
        email: "user@example.com",
        name: "Test",
        email_verified: true,
        picture: "https://example.com/pic.jpg",
      });

      await provider.refreshUserProfile();

      expect(useAuthState.getState().profile?.emailVerified).toBe(true);
    });

    test("returns false without evicting state when providerData is null (SSR reload)", async () => {
      const provider = createProvider();
      vi.mocked(oauth.userInfoRequest).mockClear();

      // SSR-seeded: profile is set, but providerData wasn't persisted.
      useAuthState.setState({
        isAuthenticated: true,
        isPending: false,
        profile: {
          sub: "user-1",
          email: "user@example.com",
          emailVerified: true,
          name: "Test",
          pictureUrl: undefined,
        },
        providerData: null,
      });

      const result = await provider.refreshUserProfile();

      expect(result).toBe(false);
      expect(oauth.userInfoRequest).not.toHaveBeenCalled();
      expect(useAuthState.getState().isAuthenticated).toBe(true);
      expect(useAuthState.getState().profile?.sub).toBe("user-1");
    });

    test("defaults emailVerified to false when userInfo omits it", async () => {
      const provider = setupRefresh({
        sub: "user-1",
        email: "user@example.com",
        name: "Test",
      });

      await provider.refreshUserProfile();

      expect(useAuthState.getState().profile?.emailVerified).toBe(false);
    });

    test("spreads custom claims from userInfo into profile", async () => {
      const provider = setupRefresh({
        sub: "user-1",
        email: "user@example.com",
        name: "Test",
        email_verified: true,
        resource_access: { api: { roles: ["admin"] } },
        custom_role: "editor",
      });

      await provider.refreshUserProfile();

      const profile = useAuthState.getState().profile;
      expect(profile?.resource_access).toEqual({ api: { roles: ["admin"] } });
      expect(profile?.custom_role).toBe("editor");
      expect(profile?.sub).toBe("user-1");
      expect(profile?.email).toBe("user@example.com");
      expect(profile?.emailVerified).toBe(true);
    });
  });

  describe("signUp config", () => {
    const mockLocation = () => {
      const loc = {
        href: "http://localhost/",
        origin: "http://localhost",
        pathname: "/",
        search: "",
        hash: "",
        assign: vi.fn(),
        replace: vi.fn(),
      };
      Object.defineProperty(window, "location", {
        configurable: true,
        value: loc,
      });
      return loc;
    };

    test("signUp({ url }) bypasses OpenID flow via location.assign", async () => {
      const loc = mockLocation();
      const provider = new OpenIDAuthenticationProvider({
        type: "openid",
        issuer: "https://issuer.example.com",
        clientId: "test-client",
        signUp: { url: "https://app.example.com/register" },
      });

      await provider.signUp({ navigate: vi.fn() }, {});

      expect(loc.assign).toHaveBeenCalledWith(
        "https://app.example.com/register",
      );
      expect(loc.replace).not.toHaveBeenCalled();
    });

    test("signUp({ url }) with relative path uses navigate", async () => {
      mockLocation();
      const navigate = vi.fn();
      const provider = new OpenIDAuthenticationProvider({
        type: "openid",
        issuer: "https://issuer.example.com",
        clientId: "test-client",
        signUp: { url: "/register" },
      });

      await provider.signUp({ navigate }, { replace: true });

      expect(navigate).toHaveBeenCalledWith("/register", { replace: true });
    });

    test("signUp({ url }) with replace uses location.replace", async () => {
      const loc = mockLocation();
      const provider = new OpenIDAuthenticationProvider({
        type: "openid",
        issuer: "https://issuer.example.com",
        clientId: "test-client",
        signUp: { url: "https://app.example.com/register" },
      });

      await provider.signUp({ navigate: vi.fn() }, { replace: true });

      expect(loc.replace).toHaveBeenCalledWith(
        "https://app.example.com/register",
      );
      expect(loc.assign).not.toHaveBeenCalled();
    });

    test("signUp({ authorizationParams }) merges params on signup but not signin", async () => {
      vi.mocked(oauth.processDiscoveryResponse).mockResolvedValue({
        ...AUTH_SERVER,
        authorization_endpoint: "https://issuer.example.com/authorize",
      });

      const provider = new OpenIDAuthenticationProvider({
        type: "openid",
        issuer: "https://issuer.example.com",
        clientId: "test-client",
        signUp: { authorizationParams: { kc_action: "register" } },
      });

      const signupLoc = mockLocation();
      await provider.signUp({ navigate: vi.fn() }, {});
      const signupUrl = new URL(signupLoc.href);
      expect(signupUrl.searchParams.get("kc_action")).toBe("register");

      const signinLoc = mockLocation();
      await provider.signIn({ navigate: vi.fn() }, {});
      const signinUrl = new URL(signinLoc.href);
      expect(signinUrl.searchParams.get("kc_action")).toBeNull();
    });
  });

  describe("authorize URL params", () => {
    let originalHref: string;

    const setLocation = (url: string) => {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: Object.assign(new URL(url), {
          assign: vi.fn(),
          replace: vi.fn(),
        }),
        writable: true,
      });
    };

    beforeEach(() => {
      originalHref = window.location.href;
    });

    afterEach(() => {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: new URL(originalHref),
        writable: true,
      });
    });

    const setAuthEndpoint = () => {
      vi.mocked(oauth.processDiscoveryResponse).mockResolvedValue({
        ...AUTH_SERVER,
        authorization_endpoint: "https://issuer.example.com/authorize",
      });
    };

    const captureAuthorizeUrl = async (
      provider: OpenIDAuthenticationProvider,
    ) => {
      let captured: URL | undefined;
      Object.defineProperty(window, "location", {
        configurable: true,
        value: {
          ...window.location,
          origin: window.location.origin,
          search: window.location.search,
          set href(value: string) {
            captured = new URL(value);
          },
          replace: (value: string) => {
            captured = new URL(value);
          },
        },
      });
      await provider.signIn({ navigate: vi.fn() as never }, {});
      if (!captured) throw new Error("authorize URL not captured");
      return captured;
    };

    test("static authorizationParams reach the authorize URL", async () => {
      setLocation("http://localhost/");
      setAuthEndpoint();

      const provider = new OpenIDAuthenticationProvider({
        type: "openid",
        issuer: "https://issuer.example.com",
        clientId: "test-client",
        authorizationParams: { organization: "org_static" },
      });

      const url = await captureAuthorizeUrl(provider);
      expect(url.searchParams.get("organization")).toBe("org_static");
    });

    test("forwards allow-listed params from current URL", async () => {
      setLocation("http://localhost/?login_hint=alice@example.com&foo=bar");
      setAuthEndpoint();

      const provider = new OpenIDAuthenticationProvider({
        type: "openid",
        issuer: "https://issuer.example.com",
        clientId: "test-client",
      });

      const url = await captureAuthorizeUrl(provider);
      expect(url.searchParams.get("login_hint")).toBe("alice@example.com");
      expect(url.searchParams.get("foo")).toBeNull();
    });

    test("URL params override static authorizationParams", async () => {
      setLocation("http://localhost/?login_hint=runtime@example.com");
      setAuthEndpoint();

      const provider = new OpenIDAuthenticationProvider({
        type: "openid",
        issuer: "https://issuer.example.com",
        clientId: "test-client",
        authorizationParams: { login_hint: "static@example.com" },
      });

      const url = await captureAuthorizeUrl(provider);
      expect(url.searchParams.get("login_hint")).toBe("runtime@example.com");
    });

    test("custom forwardAuthorizationParams extend the allow-list", async () => {
      setLocation("http://localhost/?tenant=acme");
      setAuthEndpoint();

      const provider = new OpenIDAuthenticationProvider({
        type: "openid",
        issuer: "https://issuer.example.com",
        clientId: "test-client",
        forwardAuthorizationParams: ["tenant"],
      });

      const url = await captureAuthorizeUrl(provider);
      expect(url.searchParams.get("tenant")).toBe("acme");
    });

    test("protected core params cannot be overridden via authorizationParams", async () => {
      setLocation("http://localhost/");
      setAuthEndpoint();

      const provider = new OpenIDAuthenticationProvider({
        type: "openid",
        issuer: "https://issuer.example.com",
        clientId: "test-client",
        authorizationParams: {
          client_id: "evil",
          redirect_uri: "https://evil.example.com/cb",
          response_type: "token",
          scope: "evil",
        },
      });

      const url = await captureAuthorizeUrl(provider);
      expect(url.searchParams.get("client_id")).toBe("test-client");
      expect(url.searchParams.get("redirect_uri")).toBe(
        "http://localhost/oauth/callback",
      );
      expect(url.searchParams.get("response_type")).toBe("code");
      expect(url.searchParams.get("scope")).toBe("openid profile email");
    });

    test("protected core params cannot be overridden via forwarded URL params", async () => {
      setLocation("http://localhost/?redirect_uri=https://evil.example.com/cb");
      setAuthEndpoint();

      const provider = new OpenIDAuthenticationProvider({
        type: "openid",
        issuer: "https://issuer.example.com",
        clientId: "test-client",
        forwardAuthorizationParams: ["redirect_uri"],
      });

      const url = await captureAuthorizeUrl(provider);
      expect(url.searchParams.get("redirect_uri")).toBe(
        "http://localhost/oauth/callback",
      );
    });

    test("Auth0 provider forwards organization, invitation, connection by default", async () => {
      setLocation(
        "http://localhost/?organization=org_x&invitation=inv_y&connection=google-oauth2",
      );
      setAuthEndpoint();

      const provider = auth0Auth({
        type: "auth0",
        domain: "issuer.example.com",
        clientId: "test-client",
      });

      const url = await captureAuthorizeUrl(
        provider as OpenIDAuthenticationProvider,
      );
      expect(url.searchParams.get("organization")).toBe("org_x");
      expect(url.searchParams.get("invitation")).toBe("inv_y");
      expect(url.searchParams.get("connection")).toBe("google-oauth2");
    });
  });

  describe("signOut", () => {
    const captureLogoutUrl = async (idToken?: string) => {
      vi.mocked(oauth.processDiscoveryResponse).mockResolvedValue({
        ...AUTH_SERVER,
        end_session_endpoint: "https://issuer.example.com/logout",
      });
      useAuthState.setState({
        providerData: {
          type: "openid",
          accessToken: OPAQUE_ACCESS_TOKEN,
          idToken,
          expiresOn: new Date(Date.now() + 3600_000),
          tokenType: "bearer",
          claims: undefined,
        } satisfies OpenIdProviderData,
      });

      let captured: URL | undefined;
      Object.defineProperty(window, "location", {
        configurable: true,
        value: {
          origin: "http://localhost",
          set href(value: string) {
            captured = new URL(value);
          },
        },
      });
      await createProvider().signOut({ navigate: vi.fn() as never });
      if (!captured) throw new Error("logout URL not captured");
      return captured;
    };

    test("redirects to the end_session_endpoint with the ID token", async () => {
      const url = await captureLogoutUrl("id-token");

      expect(url.origin + url.pathname).toBe(
        "https://issuer.example.com/logout",
      );
      expect(url.searchParams.get("id_token_hint")).toBe("id-token");
      expect(url.searchParams.get("client_id")).toBe("test-client");
      expect(url.searchParams.get("post_logout_redirect_uri")).toBe(
        "http://localhost/oauth/logout-callback",
      );
    });

    test("identifies the client by client_id without an ID token", async () => {
      const url = await captureLogoutUrl();

      expect(url.searchParams.has("id_token_hint")).toBe(false);
      expect(url.searchParams.get("client_id")).toBe("test-client");
    });
  });

  describe("allowInsecureRequests", () => {
    beforeEach(() => {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: new URL(
          "http://localhost/oauth/callback?state=test-state&code=test-code",
        ),
      });
      sessionStorage.setItem("oauth-state", "test-state");
      sessionStorage.setItem("code-verifier", "test-verifier");
    });

    test("passes allowInsecureRequests to discoveryRequest when enabled", async () => {
      const provider = new OpenIDAuthenticationProvider({
        type: "openid",
        issuer: "https://issuer.example.com",
        clientId: "test-client",
        allowInsecureRequests: true,
      });

      vi.mocked(oauth.processDiscoveryResponse).mockResolvedValue(AUTH_SERVER);
      vi.mocked(oauth.discoveryRequest).mockResolvedValue(new Response());

      // Trigger discovery via signIn
      vi.mocked(oauth.processDiscoveryResponse).mockResolvedValue({
        ...AUTH_SERVER,
        authorization_endpoint: "https://issuer.example.com/authorize",
      });

      Object.defineProperty(window, "location", {
        configurable: true,
        value: {
          ...window.location,
          origin: "http://localhost",
          search: "",
          set href(_: string) {},
          replace: vi.fn(),
        },
      });

      await provider.signIn({ navigate: vi.fn() as never }, {});

      expect(oauth.discoveryRequest).toHaveBeenCalledWith(
        expect.any(URL),
        expect.objectContaining({ [oauth.allowInsecureRequests]: true }),
      );
    });

    test("does not pass allowInsecureRequests to discoveryRequest when disabled", async () => {
      const provider = createProvider();

      vi.mocked(oauth.discoveryRequest).mockResolvedValue(new Response());
      vi.mocked(oauth.processDiscoveryResponse).mockResolvedValue({
        ...AUTH_SERVER,
        authorization_endpoint: "https://issuer.example.com/authorize",
      });

      Object.defineProperty(window, "location", {
        configurable: true,
        value: {
          ...window.location,
          origin: "http://localhost",
          search: "",
          set href(_: string) {},
          replace: vi.fn(),
        },
      });

      await provider.signIn({ navigate: vi.fn() as never }, {});

      expect(oauth.discoveryRequest).toHaveBeenCalledWith(
        expect.any(URL),
        expect.not.objectContaining({ [oauth.allowInsecureRequests]: true }),
      );
    });

    test("passes allowInsecureRequests to authorizationCodeGrantRequest", async () => {
      const provider = new OpenIDAuthenticationProvider({
        type: "openid",
        issuer: "https://issuer.example.com",
        clientId: "test-client",
        allowInsecureRequests: true,
      });

      vi.mocked(oauth.validateAuthResponse).mockReturnValue(
        new URLSearchParams({ code: "test-code" }),
      );
      vi.mocked(oauth.authorizationCodeGrantRequest).mockResolvedValue(
        new Response(),
      );
      vi.mocked(oauth.processAuthorizationCodeResponse).mockResolvedValue({
        access_token: "header.payload.signature",
        token_type: "bearer",
        expires_in: 3600,
        refresh_token: "test-refresh-token",
      } as oauth.TokenEndpointResponse);
      vi.mocked(oauth.userInfoRequest).mockImplementation(() =>
        Promise.resolve(
          Response.json({ sub: "user-1", email: "u@e.com", name: "U" }),
        ),
      );

      await provider.handleCallback();

      expect(oauth.authorizationCodeGrantRequest).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.anything(),
        expect.anything(),
        expect.any(String),
        expect.any(String),
        expect.objectContaining({ [oauth.allowInsecureRequests]: true }),
      );
    });

    test("passes allowInsecureRequests to refreshTokenGrantRequest", async () => {
      const provider = new OpenIDAuthenticationProvider({
        type: "openid",
        issuer: "https://issuer.example.com",
        clientId: "test-client",
        allowInsecureRequests: true,
      });

      useAuthState.setState({
        isAuthenticated: true,
        isPending: false,
        profile: {
          sub: "user-1",
          email: "u@e.com",
          emailVerified: false,
          name: "Test",
          pictureUrl: undefined,
        },
        providerData: {
          type: "openid",
          accessToken: OPAQUE_ACCESS_TOKEN,
          expiresOn: new Date(Date.now() - 1000),
          refreshToken: "test-refresh-token",
          tokenType: "bearer",
          claims: undefined,
        } satisfies OpenIdProviderData,
      });

      vi.mocked(oauth.refreshTokenGrantRequest).mockResolvedValue(
        new Response(),
      );
      vi.mocked(oauth.processRefreshTokenResponse).mockResolvedValue({
        access_token: NEW_OPAQUE_ACCESS_TOKEN,
        token_type: "bearer",
        expires_in: 3600,
      } as oauth.TokenEndpointResponse);
      vi.mocked(oauth.userInfoRequest).mockResolvedValue(
        Response.json({ sub: "user-1", email: "u@e.com", name: "Test" }),
      );

      await provider.refreshUserProfile();

      expect(oauth.refreshTokenGrantRequest).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.anything(),
        expect.anything(),
        expect.objectContaining({ [oauth.allowInsecureRequests]: true }),
      );
    });

    test("passes allowInsecureRequests to userInfoRequest", async () => {
      const provider = new OpenIDAuthenticationProvider({
        type: "openid",
        issuer: "https://issuer.example.com",
        clientId: "test-client",
        allowInsecureRequests: true,
      });

      useAuthState.setState({
        isAuthenticated: true,
        isPending: false,
        profile: {
          sub: "user-1",
          email: "u@e.com",
          emailVerified: false,
          name: "Test",
          pictureUrl: undefined,
        },
        providerData: {
          type: "openid",
          accessToken: OPAQUE_ACCESS_TOKEN,
          expiresOn: new Date(Date.now() + 3600_000),
          tokenType: "bearer",
          claims: undefined,
        } satisfies OpenIdProviderData,
      });

      vi.mocked(oauth.userInfoRequest).mockResolvedValue(
        Response.json({ sub: "user-1", email: "u@e.com", name: "Test" }),
      );

      await provider.refreshUserProfile();

      expect(oauth.userInfoRequest).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.anything(),
        expect.objectContaining({ [oauth.allowInsecureRequests]: true }),
      );
    });
  });

  describe("verifyAccessToken", () => {
    // Header {"alg":"none"}, payload {"sub":"u1","exp":1700000000}.
    // Content doesn't matter for decoding since jose.decodeJwt skips signature.
    const TOKEN_WITH_EXP =
      "eyJhbGciOiJub25lIn0.eyJzdWIiOiJ1MSIsImV4cCI6MTcwMDAwMDAwMH0.sig";

    test("returns verified profile and expiresAt from access token JWT", async () => {
      const provider = createProvider();
      vi.mocked(oauth.userInfoRequest).mockResolvedValueOnce(
        Response.json({
          sub: "u1",
          email: "u@example.com",
          name: "U",
          email_verified: true,
          picture: "https://example.com/p.png",
        }),
      );
      const result = await provider.verifyAccessToken(TOKEN_WITH_EXP);
      expect(result).toEqual({
        profile: {
          sub: "u1",
          email: "u@example.com",
          name: "U",
          emailVerified: true,
          pictureUrl: "https://example.com/p.png",
        },
        expiresAt: 1_700_000_000,
      });
    });

    test("returns null when userInfo responds not-ok", async () => {
      const provider = createProvider();
      vi.mocked(oauth.userInfoRequest).mockResolvedValueOnce(
        new Response(null, { status: 401 }),
      );
      expect(await provider.verifyAccessToken("t")).toBeUndefined();
    });

    test("throws when userInfo transport fails (→ 502 at the handler)", async () => {
      const provider = createProvider();
      vi.mocked(oauth.userInfoRequest).mockRejectedValueOnce(new Error("boom"));
      await expect(provider.verifyAccessToken("t")).rejects.toThrow("boom");
    });

    test("returns null when userInfo has no sub", async () => {
      const provider = createProvider();
      vi.mocked(oauth.userInfoRequest).mockResolvedValueOnce(
        Response.json({ email: "u@example.com" }),
      );
      expect(await provider.verifyAccessToken("t")).toBeUndefined();
    });

    test("passes allowInsecureRequests to userInfoRequest", async () => {
      const provider = new OpenIDAuthenticationProvider({
        type: "openid",
        issuer: "https://issuer.example.com",
        clientId: "test-client",
        allowInsecureRequests: true,
      });
      vi.mocked(oauth.userInfoRequest).mockResolvedValueOnce(
        Response.json({ sub: "u1", email: "u@example.com", name: "U" }),
      );

      await provider.verifyAccessToken("t");

      expect(oauth.userInfoRequest).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.anything(),
        expect.objectContaining({ [oauth.allowInsecureRequests]: true }),
      );
    });
  });

  describe("discovery caching", () => {
    const setupAuthenticated = () => {
      useAuthState.setState({
        isAuthenticated: true,
        isPending: false,
        profile: {
          sub: "user-1",
          email: "user@example.com",
          emailVerified: false,
          name: "Test",
          pictureUrl: undefined,
        },
        providerData: {
          type: "openid",
          accessToken: OPAQUE_ACCESS_TOKEN,
          expiresOn: new Date(Date.now() + 3600_000),
          tokenType: "bearer",
          claims: undefined,
        } satisfies OpenIdProviderData,
      });

      vi.mocked(oauth.userInfoRequest).mockImplementation(() =>
        Promise.resolve(
          Response.json({ sub: "user-1", email: "user@example.com" }),
        ),
      );
    };

    test("retries discovery after a failed request", async () => {
      vi.mocked(oauth.discoveryRequest)
        .mockReset()
        .mockRejectedValueOnce(new Error("network down"))
        .mockImplementation(() => Promise.resolve(new Response()));

      const provider = createProvider();
      setupAuthenticated();

      await expect(provider.refreshUserProfile()).rejects.toThrow(
        "network down",
      );
      await expect(provider.refreshUserProfile()).resolves.toBe(true);

      expect(oauth.discoveryRequest).toHaveBeenCalledTimes(2);
    });

    test("deduplicates concurrent discovery requests", async () => {
      vi.mocked(oauth.discoveryRequest).mockClear();

      const provider = createProvider();
      setupAuthenticated();

      await Promise.all([
        provider.refreshUserProfile(),
        provider.refreshUserProfile(),
        provider.refreshUserProfile(),
      ]);

      expect(oauth.discoveryRequest).toHaveBeenCalledTimes(1);
    });
  });

  describe("without UserInfo", () => {
    const ID_TOKEN_CLAIMS = {
      iss: "https://issuer.example.com",
      sub: "user-1",
      aud: "test-client",
      iat: 0,
      exp: 0,
      nonce: "test-nonce",
      auth_time: 0,
      email: "user@example.com",
      email_verified: true,
      name: "Test User",
      picture: "https://example.com/pic.jpg",
      groups: ["admins"],
    } satisfies oauth.IDToken;

    const PROFILE_FROM_CLAIMS = {
      sub: "user-1",
      email: "user@example.com",
      email_verified: true,
      emailVerified: true,
      name: "Test User",
      picture: "https://example.com/pic.jpg",
      pictureUrl: "https://example.com/pic.jpg",
      groups: ["admins"],
    };

    const createProviderWithoutUserInfo = () =>
      new OpenIDAuthenticationProvider({
        type: "openid",
        issuer: "https://issuer.example.com",
        clientId: "test-client",
        disableUserInfo: true,
      });

    const setupCallback = ({ withIdToken }: { withIdToken: boolean }) => {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: new URL(
          "http://localhost/oauth/callback?state=test-state&code=test-code",
        ),
      });
      sessionStorage.setItem("oauth-state", "test-state");
      sessionStorage.setItem("code-verifier", "test-verifier");

      vi.mocked(oauth.validateAuthResponse).mockReturnValue(
        new URLSearchParams({ code: "test-code" }),
      );
      vi.mocked(oauth.authorizationCodeGrantRequest).mockResolvedValue(
        new Response(),
      );
      vi.mocked(oauth.processAuthorizationCodeResponse).mockResolvedValue({
        access_token: OPAQUE_ACCESS_TOKEN,
        token_type: "bearer",
        expires_in: 3600,
        id_token: withIdToken ? "test-id-token" : undefined,
        refresh_token: "test-refresh-token",
      } as oauth.TokenEndpointResponse);
      vi.mocked(oauth.getValidatedIdTokenClaims).mockReturnValue(
        ID_TOKEN_CLAIMS,
      );
    };

    beforeEach(() => {
      vi.mocked(oauth.userInfoRequest).mockClear();
    });

    test("builds the profile from the ID token claims when disableUserInfo is set", async () => {
      const provider = createProviderWithoutUserInfo();
      setupCallback({ withIdToken: true });

      await provider.handleCallback();

      expect(oauth.userInfoRequest).not.toHaveBeenCalled();
      expect(useAuthState.getState()).toMatchObject({
        isAuthenticated: true,
        isPending: false,
      });
      // Token and sign-in claims (iss, aud, exp, nonce, auth_time…) are not
      // part of the profile; custom claims are.
      expect(useAuthState.getState().profile).toEqual(PROFILE_FROM_CLAIMS);
    });

    test("skips UserInfo when the issuer doesn't advertise it", async () => {
      vi.mocked(oauth.processDiscoveryResponse).mockResolvedValue({
        issuer: "https://issuer.example.com",
      });
      const provider = createProvider();
      setupCallback({ withIdToken: true });

      await provider.handleCallback();

      expect(oauth.userInfoRequest).not.toHaveBeenCalled();
      expect(useAuthState.getState().profile).toEqual(PROFILE_FROM_CLAIMS);
    });

    test("fails sign-in when the token response has no ID token", async () => {
      const provider = createProviderWithoutUserInfo();
      setupCallback({ withIdToken: false });

      await expect(provider.handleCallback()).rejects.toThrow(/no ID token/);

      expect(useAuthState.getState()).toMatchObject({
        isAuthenticated: false,
        profile: null,
        providerData: null,
      });
    });

    test("keeps the ID token across a refresh that returns none", async () => {
      const provider = createProviderWithoutUserInfo();
      useAuthState.setState({
        isAuthenticated: true,
        isPending: false,
        profile: PROFILE_FROM_CLAIMS,
        providerData: {
          type: "openid",
          accessToken: OPAQUE_ACCESS_TOKEN,
          idToken: "test-id-token",
          expiresOn: new Date(Date.now() - 1000),
          refreshToken: "test-refresh-token",
          tokenType: "bearer",
          claims: ID_TOKEN_CLAIMS,
        } satisfies OpenIdProviderData,
      });
      vi.mocked(oauth.refreshTokenGrantRequest).mockResolvedValue(
        new Response(),
      );
      vi.mocked(oauth.processRefreshTokenResponse).mockResolvedValue({
        access_token: NEW_OPAQUE_ACCESS_TOKEN,
        token_type: "bearer",
        expires_in: 3600,
      } as oauth.TokenEndpointResponse);

      expect(await provider.refreshUserProfile()).toBe(true);

      expect(oauth.userInfoRequest).not.toHaveBeenCalled();
      expect(useAuthState.getState()).toMatchObject({
        profile: PROFILE_FROM_CLAIMS,
        providerData: {
          accessToken: NEW_OPAQUE_ACCESS_TOKEN,
          idToken: "test-id-token",
          claims: ID_TOKEN_CLAIMS,
        },
      });
    });

    test("keeps the current profile when there are no ID token claims", async () => {
      const provider = createProviderWithoutUserInfo();
      const ssrProfile = {
        sub: "user-1",
        email: "user@example.com",
        emailVerified: true,
        name: "From SSR",
        pictureUrl: undefined,
      };
      // A session restored from the SSR cookie has an access token only.
      useAuthState.setState({
        isAuthenticated: true,
        isPending: false,
        profile: ssrProfile,
        providerData: {
          type: "openid",
          accessToken: OPAQUE_ACCESS_TOKEN,
          expiresOn: new Date(Date.now() + 3600_000),
          tokenType: "Bearer",
          claims: undefined,
        } satisfies OpenIdProviderData,
      });

      expect(await provider.refreshUserProfile()).toBe(false);

      expect(oauth.userInfoRequest).not.toHaveBeenCalled();
      expect(useAuthState.getState().profile).toEqual(ssrProfile);
    });

    describe("verifyAccessToken", () => {
      let privateKey: CryptoKey;
      let otherPrivateKey: CryptoKey;
      let jwks: jose.JSONWebKeySet;

      beforeAll(async () => {
        const pair = await jose.generateKeyPair("RS256");
        privateKey = pair.privateKey;
        otherPrivateKey = (await jose.generateKeyPair("RS256")).privateKey;
        jwks = {
          keys: [
            {
              ...(await jose.exportJWK(pair.publicKey)),
              alg: "RS256",
              kid: "k1",
            },
          ],
        };
      });

      beforeEach(() => {
        // The local key set stands in for the issuer's remote JWKS.
        vi.mocked(jose.createRemoteJWKSet).mockImplementation(
          () =>
            jose.createLocalJWKSet(jwks) as unknown as ReturnType<
              typeof jose.createRemoteJWKSet
            >,
        );
      });

      const sign = (
        claims: jose.JWTPayload,
        {
          key = privateKey,
          exp = Math.floor(Date.now() / 1000) + 3600,
        }: { key?: CryptoKey; exp?: number | null } = {},
      ) => {
        const jwt = new jose.SignJWT(claims)
          .setProtectedHeader({ alg: "RS256", kid: "k1" })
          .setIssuedAt();
        return (exp === null ? jwt : jwt.setExpirationTime(exp)).sign(key);
      };

      const USER_CLAIMS = {
        iss: "https://issuer.example.com",
        azp: "test-client",
        sub: "user-1",
        email: "user@example.com",
        email_verified: true,
        name: "Test User",
        picture: "https://example.com/pic.jpg",
      };

      test("verifies a JWT access token against the issuer's JWKS", async () => {
        const provider = createProviderWithoutUserInfo();
        const exp = Math.floor(Date.now() / 1000) + 600;

        const result = await provider.verifyAccessToken(
          await sign(USER_CLAIMS, { exp }),
        );

        expect(result).toEqual({
          profile: {
            sub: "user-1",
            email: "user@example.com",
            name: "Test User",
            emailVerified: true,
            pictureUrl: "https://example.com/pic.jpg",
          },
          expiresAt: exp,
        });
        expect(jose.createRemoteJWKSet).toHaveBeenCalledWith(
          new URL("https://issuer.example.com/jwks"),
        );
        expect(oauth.userInfoRequest).not.toHaveBeenCalled();
      });

      test("is used when the issuer doesn't advertise UserInfo", async () => {
        vi.mocked(oauth.processDiscoveryResponse).mockResolvedValue({
          issuer: "https://issuer.example.com",
          jwks_uri: "https://issuer.example.com/jwks",
        });
        const provider = createProvider();

        const result = await provider.verifyAccessToken(
          await sign(USER_CLAIMS),
        );

        expect(result?.profile.sub).toBe("user-1");
        expect(oauth.userInfoRequest).not.toHaveBeenCalled();
      });

      test("rejects a token from another issuer", async () => {
        const provider = createProviderWithoutUserInfo();
        const token = await sign({
          ...USER_CLAIMS,
          iss: "https://evil.example.com",
        });

        expect(await provider.verifyAccessToken(token)).toBeUndefined();
      });

      test("rejects a token signed by another key", async () => {
        const provider = createProviderWithoutUserInfo();
        const token = await sign(USER_CLAIMS, { key: otherPrivateKey });

        expect(await provider.verifyAccessToken(token)).toBeUndefined();
      });

      test("rejects an expired token", async () => {
        const provider = createProviderWithoutUserInfo();
        const token = await sign(USER_CLAIMS, {
          exp: Math.floor(Date.now() / 1000) - 60,
        });

        expect(await provider.verifyAccessToken(token)).toBeUndefined();
      });

      test("rejects a token without exp", async () => {
        const provider = createProviderWithoutUserInfo();
        const token = await sign(USER_CLAIMS, { exp: null });

        expect(await provider.verifyAccessToken(token)).toBeUndefined();
      });

      test("rejects a token issued to another client", async () => {
        const provider = createProviderWithoutUserInfo();
        const token = await sign({
          ...USER_CLAIMS,
          azp: "other-client",
          aud: "other-client",
        });

        expect(await provider.verifyAccessToken(token)).toBeUndefined();
      });

      test.each([
        { aud: ["https://api.example.com", "test-client"] },
        { client_id: "test-client" },
        { cid: "test-client" },
      ])("accepts a token issued to this client via %o", async (claims) => {
        const provider = createProviderWithoutUserInfo();
        const { azp: _, ...withoutAzp } = USER_CLAIMS;
        const token = await sign({ ...withoutAzp, ...claims });

        expect(await provider.verifyAccessToken(token)).toBeDefined();
      });

      test("rejects a token without sub", async () => {
        const provider = createProviderWithoutUserInfo();
        const { sub: _, ...withoutSub } = USER_CLAIMS;

        expect(
          await provider.verifyAccessToken(await sign(withoutSub)),
        ).toBeUndefined();
      });

      test("rejects opaque access tokens", async () => {
        const provider = createProviderWithoutUserInfo();

        expect(
          await provider.verifyAccessToken(OPAQUE_ACCESS_TOKEN),
        ).toBeUndefined();
      });

      test("checks the audience when one is configured", async () => {
        const provider = new OpenIDAuthenticationProvider({
          type: "openid",
          issuer: "https://issuer.example.com",
          clientId: "test-client",
          audience: "https://api.example.com",
          disableUserInfo: true,
        });

        expect(
          await provider.verifyAccessToken(
            await sign({ ...USER_CLAIMS, aud: "https://other.example.com" }),
          ),
        ).toBeUndefined();
        expect(
          await provider.verifyAccessToken(
            await sign({ ...USER_CLAIMS, aud: "https://api.example.com" }),
          ),
        ).toBeDefined();
      });

      test("throws when the JWKS can't be loaded (→ 502 at the handler)", async () => {
        vi.mocked(jose.createRemoteJWKSet).mockImplementation(
          () =>
            (async () => {
              throw new jose.errors.JWKSTimeout();
            }) as unknown as ReturnType<typeof jose.createRemoteJWKSet>,
        );
        const provider = createProviderWithoutUserInfo();

        await expect(
          provider.verifyAccessToken(await sign(USER_CLAIMS)),
        ).rejects.toBeInstanceOf(jose.errors.JWKSTimeout);
      });

      test("throws when the JWKS endpoint responds with an error (→ 502, cookies kept)", async () => {
        const { createRemoteJWKSet } =
          await vi.importActual<typeof jose>("jose");
        vi.mocked(jose.createRemoteJWKSet).mockImplementation((url) =>
          createRemoteJWKSet(url),
        );
        vi.stubGlobal(
          "fetch",
          vi.fn(async () => new Response(null, { status: 503 })),
        );
        const provider = createProviderWithoutUserInfo();

        try {
          await expect(
            provider.verifyAccessToken(await sign(USER_CLAIMS)),
          ).rejects.toThrow(/200 OK/);
        } finally {
          vi.unstubAllGlobals();
        }
      });

      test("throws when the issuer advertises no jwks_uri", async () => {
        vi.mocked(oauth.processDiscoveryResponse).mockResolvedValue({
          issuer: "https://issuer.example.com",
        });
        const provider = createProviderWithoutUserInfo();

        await expect(
          provider.verifyAccessToken(await sign(USER_CLAIMS)),
        ).rejects.toThrow(/jwks_uri/);
      });
    });
  });

  test("self heals providerData when providerData.type is undefined", async () => {
    const provider = createProvider();

    useAuthState.setState({
      isAuthenticated: true,
      isPending: false,
      profile: {
        sub: "user-1",
        email: "user@example.com",
        emailVerified: false,
        name: "Test",
        pictureUrl: undefined,
      },
      providerData: {
        type: undefined,
        accessToken: OPAQUE_ACCESS_TOKEN,
        expiresOn: new Date(Date.now() - 1000),
        refreshToken: "test-refresh-token",
        tokenType: "bearer",
        claims: undefined,
      } satisfies OpenIdProviderData,
    });

    vi.mocked(oauth.refreshTokenGrantRequest).mockResolvedValue(new Response());
    vi.mocked(oauth.processRefreshTokenResponse).mockResolvedValue({
      access_token: NEW_OPAQUE_ACCESS_TOKEN,
      token_type: "bearer",
      expires_in: 3600,
    } as oauth.TokenEndpointResponse);

    vi.mocked(oauth.userInfoRequest).mockResolvedValue(
      Response.json({
        sub: "user-1",
        email: "user@example.com",
        name: "Test",
      }),
    );

    await provider.refreshUserProfile();

    expect(useAuthState.getState().providerData?.type).toBe("openid");
  });
});
