---
title: API Reference
sidebar_icon: square-library
description:
  Learn how to configure the `apis` setting in Zudoku to generate API reference documentation from
  OpenAPI files, including file and URL references, versioning, customization options, and OpenAPI
  extensions.
---

The `apis` configuration setting in the [Zudoku Configuration](./overview.md) file allows you to
specify the OpenAPI document that you want to use to generate your API reference documentation.

There are multiple ways to reference an API file in the configuration including using a URL or a
local file path. The OpenAPI document can be in either JSON or YAML format.

## File Reference

You can reference a local OpenAPI document by setting the `type` to `file` and providing the path to
the file.

```ts title=zudoku.config.ts
const config = {
  // ...
  apis: {
    type: "file",
    input: "./openapi.json", // Supports JSON and YAML files (ex. openapi.yaml)
    path: "/api",
  },
  // ...
};
```

### Publish a canonical OpenAPI document

For agents, API clients, and discovery tools, you can opt a file-based API into a stable public
OpenAPI URL:

```ts title=zudoku.config.ts
const config = {
  apis: {
    type: "file",
    input: "./openapi.json",
    path: "/api",
    publish: {
      path: "/openapi.json",
    },
  },
};
```

The endpoint is available in development and is written into the production build. Its format and
media type follow the configured extension: use `.json` for `application/json`, or `.yaml`/`.yml`
for `application/yaml`. The path must be root-relative, cannot contain traversal, query, or fragment
components, and is relative to the Zudoku site. For example, with `basePath: "/docs"`, the example
above is served at `/docs/openapi.json`.

Published documents use the processed schema, including bundled external references and configured
[schema processors](../guides/processors.mdx). If an API has multiple file versions, the first
`input` entry is the primary version published at the canonical URL. Publishing is intentionally
configured per API: Zudoku will not choose an API automatically on multi-API sites, and a build
fails if two APIs configure the same publication path. The build also fails instead of overwriting
an existing `public/` file or generated artifact at that path.

To report schema authoring gaps that reduce LLM function-calling compatibility, enable the optional
agent-quality audit:

```ts title=zudoku.config.ts
publish: {
  path: "/openapi.json",
  agentQuality: true,
},
```

The audit reports build warnings for missing or duplicate `operationId` values, missing operation
descriptions, untyped parameters, missing or untyped request bodies on write operations, and
responses without typed schemas. It does not modify the published document or fail the build.

## URL Reference

:::danger{title="Recommendation"}

We strongly recommend using `type: "file"` for your OpenAPI schemas. When using URL based
references, all schema processing occurs at runtime in the browser. This can cause noticeable
performance issues with large OpenAPI documents and some features may not be fully supported due to
the added complexity of runtime processing.

:::

If your OpenAPI document is accessible elsewhere via URL you can use this configuration, changing
the `input` value to the URL of your own OpenAPI document (you can use the Rick & Morty API document
if you want to test and play around):

```ts title=zudoku.config.ts
const config = {
  // ...
  apis: {
    type: "url",
    input: "https://api.rickandmorty.zuplo.io/openapi.json",
    path: "/api",
  },
  // ...
};
```

:::caution{title="CORS Policy"}

If you are using a URL to reference your OpenAPI document, you may need to ensure that the server
hosting the document has the correct CORS policy in place to allow the Zudoku site to access it.

:::

## Versioning

### File-based Versioning

When using `type: "file"`, you can provide an array of file paths to create versioned API
documentation. Version metadata is automatically extracted from each OpenAPI schema at build time:

```ts title=zudoku.config.ts
const config = {
  apis: {
    type: "file",
    input: [
      // Order of the array determines the order of the versions
      "./openapi-v2.json",
      "./openapi-v1.json",
    ],
    path: "/api",
  },
};
```

If you need to override version metadata, you can specify it explicitly:

```ts title=zudoku.config.ts
const config = {
  apis: {
    type: "file",
    input: [
      // Order of the array determines the order of the versions
      {
        path: "v2",
        label: "Version 2.0",
        input: "./openapi-v2.json",
      },
      {
        path: "v1",
        label: "Version 1.0",
        input: "./openapi-v1.json",
      },
    ],
    path: "/api",
  },
};
```

You can specify:

- `input`: Path to the OpenAPI document (required)
- `path`: Version identifier used in the URL path (e.g., `/api/v2`)
- `label`: Optional display name for the version selector

You can also mix strings and objects in the array - use strings for defaults and objects when you
need to customize:

```ts title=zudoku.config.ts
const config = {
  apis: {
    type: "file",
    input: [
      {
        path: "latest",
        label: "Latest (2.0)",
        input: "./openapi-v2.json",
      },
      "./openapi-v1.json", // Uses info.version from the document
    ],
    path: "/api",
  },
};
```

### Splitting a Single Schema

If you have one schema containing multiple API versions (e.g. `/v1/...` and `/v2/...` paths), you
can split it into separate versions by appending query parameters to the input path:

```ts title=zudoku.config.ts
const config = {
  apis: {
    type: "file",
    input: ["openapi.json?prefix=/v2", "openapi.json?prefix=/v1"],
    path: "/api",
  },
};
```

The query parameters are passed to [schema processors](../guides/processors) via the `params`
argument, where you can filter the schema based on their values. See
[Using Query Parameters to Split Schemas](../guides/processors#using-query-parameters-to-split-schemas)
for a full example.

### URL-based Versioning

When using `type: "url"`, you can provide an array of version configurations. Since URL-based
schemas cannot be processed at build time, you must explicitly specify the version identifier and
optional label:

```ts title=zudoku.config.ts
const config = {
  apis: {
    type: "url",
    input: [
      {
        path: "v2",
        label: "Version 2.0",
        input: "https://api.example.com/openapi-v2.json",
      },
      {
        path: "v1",
        label: "Version 1.0",
        input: "https://api.example.com/openapi-v1.json",
      },
    ],
    path: "/api",
  },
};
```

Each URL version object requires:

- `path`: Version identifier used in the URL path (e.g., `/api/v2`)
- `input`: URL to the OpenAPI document
- `label`: Optional display name for the version selector (defaults to `path` if not provided)

::if{mode=opensource}

## Server variables

If your OpenAPI document declares
[server variables](https://spec.openapis.org/oas/v3.1.0#server-variable-object) in a server URL,
Zudoku lets readers pick the values themselves. The API reference shows a **Server** row above the
operations. When the selected server has variables, an **Edit server variables** button appears
beside its URL. Selecting it opens a panel with the resolved URL and one field per variable, with
the variable's `description` under each field.

```json title="openapi.json"
{
  "servers": [
    {
      "url": "https://{sector}.relay.example.com:{port}/{basePath}",
      "variables": {
        "sector": {
          "default": "sol",
          "enum": ["sol", "alpha-centauri", "proxima"],
          "description": "Star sector of the relay node"
        },
        "port": {
          "default": "8443",
          "description": "Relay port"
        },
        "basePath": {
          "default": "v1"
        }
      }
    }
  ]
}
```

- **Enum values:** a variable with an `enum` renders as a dropdown that offers only the listed
  values.
- **Free text:** a variable without an `enum` renders as a text field that shows the `default` as
  its placeholder. Clearing the field returns the variable to its `default`.
- **Remembered values:** Zudoku stores the values in the reader's browser, so they are still there
  on the next visit. Values are stored per server URL template. A stored value that is no longer in
  a variable's `enum` is ignored, and the `default` applies instead.
- **Shared by server URL template:** the playground sends requests to the resolved URL, and the code
  samples Zudoku generates in the sidecar use the same values for the same server, so a generated
  sample matches what the playground calls. Values are tied to the exact server URL template, not to
  the variable name. An operation or path that declares a server with a different URL template keeps
  its own values, and the **Server** row edits only the document's root servers.
- **Author-supplied samples:** samples you provide with `x-code-samples` are shown exactly as
  written. Changing a server variable doesn't update a URL inside them.

::

## Options

The `options` field allows you to customize the API reference behavior:

```ts title=zudoku.config.ts
const config = {
  apis: {
    type: "file",
    input: "./openapi.json",
    path: "/api",
    options: {
      examplesLanguage: "shell", // Default language for code examples
      supportedLanguages: [
        { value: "shell", label: "cURL" },
        { value: "javascript", label: "JavaScript" },
      ],
      disablePlayground: false, // Disable the interactive API playground
      disableSidecar: false, // Disable the sidecar completely
      disableRequestBox: false, // Hide the request box at the top of the sidecar
      disableSecurity: true, // Disable security scheme display and playground auth (default)
      disableMcpAuthInstructions: false, // Hide auth steps in the MCP server card
      showVersionSelect: "if-available", // Control version selector visibility
      servers: "gateway", // On Zuplo, show the gateway URL as the server
      expandAllTags: true, // Control initial expanded state of tag categories
      showInfoPage: true, // Always show the info page (unset = show only if a description is set)
      schemaDownload: {
        enabled: true, // Enable schema download button
        fileName: "schema", // Set name of the schema file when downloaded
      },
    },
  },
};
```

Available options:

- `examplesLanguage`: Set default language for code examples
- `supportedLanguages`: Array of language options for code examples. Each option has `value` (code
  identifier) and `label` (display name)
- `disablePlayground`: Disable the interactive API playground globally
- `disableSidecar`: Disable the sidecar panel completely
- `disableRequestBox`: Hide the request box at the top of the sidecar. The box holds the method and
  path, the generated code snippet with its language selector, the auth selector and the button that
  opens the playground, so hiding it also removes the way to open the playground. The request body
  and response examples below it are still shown. Operations can override this with
  [`x-zudoku-request-box-enabled`](../openapi-extensions/x-zudoku-request-box-enabled)
- `disableSecurity`: Disable OpenAPI security scheme display (auth badges on operations, security
  schemes section on the info page, and the Authorize dialog in the playground). Disabled by default
  (`true`). Set to `false` to enable security scheme support
- `disableMcpAuthInstructions`: Hide the authentication instructions on
  [MCP server](/docs/guides/mcp-servers) endpoints. The MCP card normally derives a credential
  header from the operation's security scheme and shows it in every install snippet. Set to `true`
  to render the server as unauthenticated instead — no header snippets and no "replace
  `YOUR_API_KEY`" steps
- `showVersionSelect`: Control version selector visibility
  - `"if-available"`: Show version selector only when multiple versions exist (default)
  - `"always"`: Always show version selector (disabled if only one version)
  - `"hide"`: Never show version selector
- `servers`: Control which servers the API reference shows for a file schema when the site is built
  on Zuplo. Sites built elsewhere always show the document's `servers`
  - `"gateway"`: Replace the document's `servers` with the URL of the Zuplo gateway the site belongs
    to (default)
  - `"document"`: Keep the `servers` from the OpenAPI document, for example when the API is served
    from another host
- `expandAllTags`: Control initial expanded state of tag categories (default: `true`)
- `showInfoPage`: Control the API information page shown as the index route. Set to `true` to always
  show it, or `false` to always redirect the API root to the first tag. When unset, the page is
  shown only if the API has a description, otherwise the API root redirects to the first tag
- `schemaDownload`: Enable schema download functionality. When enabled, displays a button allowing
  users to download the OpenAPI schema, copy it to clipboard, or open in a new tab.
  - `enabled`: Enable or disable the schema download button
  - `fileName`: Set name of the schema file when downloaded (default: `schema`). Note: Do not
    include a file extension, as that is added automatically based on the input file type.
- `transformExamples`: Function to transform request/response examples before rendering. See
  [Transforming Examples](../guides/transforming-examples.md) for detailed usage
- `generateCodeSnippet`: Function to generate custom code snippets for the API playground. See
  [Advanced Configuration](#advanced-configuration) below

## Default Options

Instead of setting options for each API individually, you can use `defaults.apis` to set global
defaults that apply to all APIs:

```ts title=zudoku.config.ts
const config = {
  defaults: {
    apis: {
      examplesLanguage: "shell", // Default language for code examples
      disablePlayground: false, // Disable the interactive API playground
      disableSidecar: false, // Disable the sidecar completely
      disableRequestBox: false, // Hide the request box at the top of the sidecar
      disableSecurity: true, // Disable security scheme display and playground auth (default)
      disableMcpAuthInstructions: false, // Hide auth steps in the MCP server card
      showVersionSelect: "if-available", // Control version selector visibility
      expandAllTags: false, // Control initial expanded state of tag categories
      showInfoPage: true, // Always show the info page (unset = show only if a description is set)
      schemaDownload: {
        enabled: true, // Enable schema download button
        fileName: "schema", // Set name of the schema file when downloaded
      },
    },
  },
  apis: {
    type: "file",
    input: "./openapi.json",
    path: "/api",
  },
};
```

Individual API options will override these defaults when specified.

## AI Assistants

The schema download dropdown includes AI assistant options (Claude, ChatGPT) by default. You can
customize or disable these using the top-level `aiAssistants` configuration. See
[AI Assistants](./ai-assistants.md) for full documentation.

## Advanced Configuration

### Custom Code Snippets

Use `generateCodeSnippet` to generate custom code snippets instead of the default HTTP examples.
This is useful when you want to show SDK usage or language-specific implementations.

```tsx title=zudoku.config.tsx
const config: ZudokuConfig = {
  apis: {
    type: "file",
    input: "./openapi.json",
    path: "/api",
    options: {
      supportedLanguages: [
        { value: "js", label: "JavaScript" },
        { value: "python", label: "Python" },
      ],
      generateCodeSnippet: ({ selectedLang, selectedServer, operation, example }) => {
        if (operation.operationId === "createUser") {
          if (selectedLang === "js") {
            return `
import { Client } from "@mycompany/sdk";

const client = new Client({ baseUrl: "${selectedServer}" });
const user = await client.createUser(${JSON.stringify(example, null, 2)});
            `.trim();
          }
          if (selectedLang === "python") {
            return `
from mycompany import Client

client = Client(base_url="${selectedServer}")
user = client.create_user(${JSON.stringify(example)})
            `.trim();
          }
        }
        // Return false to use default snippet generation
        return false;
      },
    },
  },
};
```

The function receives:

- `selectedLang`: Currently selected language from `supportedLanguages`
- `selectedServer`: Currently selected server URL
- `operation`: The OpenAPI operation object
- `example`: The current request body example

Return a string with the custom snippet, or `false` to fall back to default generation.

## Extensions

Zudoku supports OpenAPI extensions (properties starting with `x-`) to customize behavior at
different levels of your API documentation.

### Operations

- `x-zudoku-playground-enabled`: Control playground visibility for an operation (default: `true`)
- `x-zudoku-request-box-enabled`: Control request box visibility in the sidecar for an operation
  (default: `true`). See
  [`x-zudoku-request-box-enabled`](../openapi-extensions/x-zudoku-request-box-enabled)
- `x-internal`: Hide an operation from the documentation. Also works on path items and parameters.
  See [`x-internal`](../openapi-extensions/x-internal)
- `x-explorer-enabled`: Alias for `x-zudoku-playground-enabled` for compatibility

Example:

```json
{
  "paths": {
    "/users": {
      "get": {
        "summary": "Get users",
        "x-zudoku-playground-enabled": false, // Disable playground for this operation
        "x-zudoku-request-box-enabled": false // Hide the sidecar request box for this operation
      }
    }
  }
}
```

### Tags

Extensions that can be applied to tag categories:

- `x-zudoku-collapsed`: Control initial collapsed state of a tag category (default: `true`)
- `x-zudoku-collapsible`: Control if a tag category can be collapsed (default: `true`)
- `x-zudoku-seo`: Set the page title and meta description of a tag's page without changing its
  sidebar label or heading. See [`x-zudoku-seo`](../openapi-extensions/x-zudoku-seo)

Example:

```json
{
  "tags": [
    {
      "name": "Users",
      "x-zudoku-collapsed": false
    }
  ]
}
```

### Tag Groups

Use `x-tagGroups` at the root of your OpenAPI document to group tags together in the navigation:

```yaml
x-tagGroups:
  - name: Shipment
    tags:
      - Packages
      - Parcels
      - Letters
```

## Metadata

Your API reference page metadata is sourced directly from your OpenAPI spec. The
[`info`](https://spec.openapis.org/oas/v3.1.0#info-object) object is used set the corresponding tags
in the page's `head`.

| Metadata Property | OpenAPI Property | Comment                                                                                                                                        |
| ----------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| title             | `info.title`     | If `metadata.title` is set as a template string (ex. `%s - My Company`) it will be used                                                        |
| description       | `info.summary`   | `info.summary` is preferred as it is shorter and plaintext-only, but Zudoku will fall back to the `info.description` if no summary is provided |
