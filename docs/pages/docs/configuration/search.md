---
title: Search
sidebar_icon: search-code
description:
  Learn how to configure and customize search functionality in Zudoku, including setup instructions
  for Pagefind and Inkeep providers, result transformation, and ranking options.
---

Zudoku offers search functionality that enhances user experience by enabling content discovery
across your site. When configured, a search bar will appear in the header, allowing users to quickly
find relevant information on any page.

We currently support three search providers:

- [Pagefind](https://pagefind.app/)
- [Algolia DocSearch](https://docsearch.algolia.com/)
- [Inkeep](https://inkeep.com/)

## Pagefind

[Pagefind](https://pagefind.app/) is a lightweight, static search library that can be used to add
search to your Zudoku site without any external services.

To enable pagefind search, configure the `search` option in your configuration:

```typescript
{
  search: {
    type: "pagefind",
    // Optional: Maximum number of sub results per page
    maxSubResults: 3,
    // Optional: Configure search result ranking (defaults shown below)
    ranking: {
      termFrequency: 0.8,
      pageLength: 0.6,
      termSimilarity: 1.2,
      termSaturation: 1.2,
    },
  }
}
```

### Transforming/Filtering Search Results

You can transform or filter search results using the `transformResults` option. This function
receives the search result along with the current auth state and context, allowing you to:

- Filter results based on user permissions
- Modify result content
- Add custom results

The type of `result` is the same as
[the type returned by Pagefind's search API](https://github.com/Pagefind/pagefind/blob/03552d041d9533b09563f6c50466b25d394ece64/pagefind_web_js/types/index.d.ts#L123-L160).

```typescript
{
  search: {
    type: "pagefind",
    transformResults: ({ result, auth, context }) => {
      // Return false to filter out the result
      if (!auth.isAuthenticated) return false;

      // Return true or undefined to keep the original result
      if (result.url.includes("/private/")) return true;

      // Return a modified result
      return {
        ...result,
        title: `${result.title} (${context.meta.title})`
      };
    }
  }
}
```

For more information about how Pagefind's ranking system works and how to customize it for your
content, see the [Pagefind ranking documentation](https://pagefind.app/docs/ranking/).

## Algolia DocSearch

[Algolia DocSearch](https://docsearch.algolia.com/) is a free search solution for open-source
documentation sites. You can apply for the free DocSearch program or use your own Algolia account.

:::note

Algolia DocSearch is provided as a separate plugin package (`@zudoku/plugin-search-algolia`). We are
experimenting with external plugin packages as a distribution model for new integrations.

:::

### Installation

```bash
npm install @zudoku/plugin-search-algolia
```

### Configuration

Import the plugin and add it to the `plugins` array in your Zudoku configuration:

```typescript
import { algoliaSearchPlugin } from "@zudoku/plugin-search-algolia";

const config = {
  plugins: [
    algoliaSearchPlugin({
      appId: "YOUR_APP_ID",
      apiKey: "YOUR_SEARCH_API_KEY",
      indices: ["YOUR_INDEX_NAME"],
    }),
  ],
};
```

You can get your credentials by [applying for DocSearch](https://docsearch.algolia.com/apply/) or
creating an index through the [Algolia dashboard](https://www.algolia.com/dashboard).

Any additional [DocSearch options](https://docsearch.algolia.com/docs/api/) can be passed alongside
the required fields.

## Inkeep

[Inkeep](https://inkeep.com/) is an AI-powered search and chat platform that can index your
documentation and provide intelligent search capabilities to your users.

### Setting up Inkeep Integration

Before you can use Inkeep search in your Zudoku site, you need to set up an Inkeep integration and
have your site indexed. Here's how to get started:

#### 1. Create an Inkeep Account

1. Go to [Inkeep](https://inkeep.com/) and sign up for an account
2. Navigate to the [Inkeep Portal](https://portal.inkeep.com/)

#### 2. Set up Site Indexing

1. In the Inkeep Portal, create a new project or integration
2. Configure your site URL so Inkeep can crawl and index your documentation
3. Ensure your Zudoku site is deployed and publicly accessible for indexing
4. Wait for Inkeep to crawl and index your site content (this may take some time)

#### 3. Get Your Integration Credentials

To add Inkeep search to your site you will need to copy some variables from your
[Inkeep account setting](https://portal.inkeep.com/):

- API Key
- Integration ID
- Organization ID

#### 4. Configure Zudoku

Once you have your credentials and your site is indexed, you can configure the `search` option in
your [Zudoku Configuration](./overview.md):

```typescript
{
  // ...
  search: {
    type: "inkeep",
    apiKey: "<your-api-key>",
    integrationId: "<your-integration-id>",
    organizationId: "<your-organization-id>",
    primaryBrandColor: "#26D6FF",
    organizationDisplayName: "Your Organization Name",
  }
  // ...
}
```

### Choosing the Inkeep Version

Zudoku loads Inkeep's [`@inkeep/cxkit-js`](https://www.npmjs.com/package/@inkeep/cxkit-js) widget
from the jsDelivr CDN and pins it to a version tested with your Zudoku release. Set `version` to
load a different one, for example to use a new Inkeep feature before upgrading Zudoku or to stay on
an older version:

```typescript
{
  // ...
  search: {
    type: "inkeep",
    version: "0.5.119",
    // ...required fields from above
  },
  // ...
}
```

`version` accepts an exact version (`"0.5.119"`), a range (`"0.5"`), or a tag (`"latest"`). With a
range or tag, new Inkeep releases reach your site without a deploy, so an exact version is the safer
choice for production.

Zudoku validates only `version` and the required fields, and passes your other settings to the
widget without checking them. The TypeScript types always describe the default version, whichever
version you load. If you pick another version, check that it supports the settings you use: the
widget can ignore a setting it doesn't know without showing an error.

### Customizing Inkeep

Any other [base settings](https://docs.inkeep.com/cloud/ui-components/common-settings/base) can be
set alongside the required fields, for example `filters` to scope results or `transformSource` to
customize how sources are displayed.

You can also pass
[`searchSettings`](https://docs.inkeep.com/cloud/ui-components/common-settings/search),
[`aiChatSettings`](https://docs.inkeep.com/cloud/ui-components/common-settings/ai-chat), and
`modalSettings` to customize the respective parts of the search experience. They are merged with
Zudoku's defaults and passed through to Inkeep as-is, so any option Inkeep supports can be used —
including ones added after this Zudoku version was released.

Zudoku owns the search modal's open state, so `modalSettings.isOpen` is managed for you. The
<kbd>⌘</kbd>+<kbd>K</kbd> / <kbd>Ctrl</kbd>+<kbd>K</kbd> shortcut is handled by Zudoku's search
button as well, which is why Inkeep's own `shortcutKey` is disabled by default. Setting it adds an
additional shortcut rather than replacing it.

For example, to categorize results into tabs based on their URL:

```typescript
{
  // ...
  search: {
    type: "inkeep",
    // ...required fields from above
    transformSource: (source) => {
      if (!source.url.includes("/blog/")) return source;
      return { ...source, tabs: [...(source.tabs ?? []), "Blog"] };
    },
    searchSettings: {
      tabs: [["All", { isAlwaysVisible: true }], "Blog"],
    },
    aiChatSettings: {
      aiAssistantName: "My Assistant",
    },
  },
  // ...
}
```
