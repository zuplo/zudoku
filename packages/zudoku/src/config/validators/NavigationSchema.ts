import path from "node:path";
import { glob } from "glob";
import type { RootContent } from "hast";
import type { LucideIcon } from "lucide-react";
import type { Heading, PhrasingContent } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { mdxFromMarkdown } from "mdast-util-mdx";
import type { MdxJsxTextElement } from "mdast-util-mdx-jsx";
import { mdxjs } from "micromark-extension-mdxjs";
import type { SortableType } from "../../lib/navigation/applyRules.js";
import { joinUrl } from "../../lib/util/joinUrl.js";
import { readFrontmatter } from "../../lib/util/readFrontmatter.js";
import type { ConfigWithMeta } from "../loader.js";
import type {
  InputNavigationCategory,
  InputNavigationCategoryLinkDoc,
  InputNavigationCustomPage,
  InputNavigationDoc,
  InputNavigationFilter,
  InputNavigationItem,
  InputNavigationLink,
  InputNavigationSection,
  InputNavigationSeparator,
  NavigationInsertRule,
  NavigationModifyRule,
  NavigationMoveRule,
  NavigationRemoveRule,
  NavigationRule,
  NavigationSortRule,
} from "./InputNavigationSchema.js";

type ReplaceFields<Base, Overrides> = Omit<Base, keyof Overrides> & Overrides;
// string icons will be transformed to `LucideIcon` in `vite/plugin-navigation.ts`
type ResolvedIcon = { icon?: LucideIcon | string };

// `doc` items can have string shorthands, but this resolver will resolve them to the full type
type FinalNavigationDoc = Extract<InputNavigationDoc, { type: "doc" }>;
type FinalNavigationCategoryLinkDoc = Extract<
  InputNavigationCategoryLinkDoc,
  { type: "doc" }
>;

export type NavigationDoc = ReplaceFields<
  FinalNavigationDoc,
  {
    label: string;
    categoryLabel?: string;
    path: string;
    rich?: RootContent[];
  } & ResolvedIcon
>;

export type NavigationLink = ReplaceFields<InputNavigationLink, ResolvedIcon>;

export type NavigationCategoryLinkDoc = ReplaceFields<
  FinalNavigationCategoryLinkDoc,
  { label: string; categoryLabel?: string; path: string } & ResolvedIcon
>;

export type NavigationCategoryLinkLink = {
  type: "link";
  to: string;
  label?: string;
} & ResolvedIcon;

export type NavigationCategoryLink =
  | NavigationCategoryLinkDoc
  | NavigationCategoryLinkLink;

export type NavigationCategory = ReplaceFields<
  InputNavigationCategory,
  {
    items: NavigationItem[];
    link?: NavigationCategoryLink;
  } & ResolvedIcon
>;
export type NavigationCustomPage = ReplaceFields<
  InputNavigationCustomPage,
  ResolvedIcon
>;

export type NavigationSeparator = InputNavigationSeparator & { label: string };

export type NavigationSection = InputNavigationSection;

export type NavigationFilter = InputNavigationFilter & { label: string };

export type NavigationItem =
  | NavigationDoc
  | NavigationLink
  | NavigationCategory
  | NavigationCustomPage
  | NavigationSeparator
  | NavigationSection
  | NavigationFilter;

export type SortableNavigationItem = Extract<
  NavigationItem,
  { type: SortableType }
>;

export type Navigation = NavigationItem[];

const extractTitleFromContent = (content: string): string | undefined =>
  content.match(/^\s*#\s(.*)$/m)?.at(1);

type MdxPhrasingContent = PhrasingContent | MdxJsxTextElement;

const isMdxJsxElement = (node: MdxPhrasingContent): node is MdxJsxTextElement =>
  node.type === "mdxJsxTextElement";

const mdastToString = (node: MdxPhrasingContent | Heading): string => {
  if ("value" in node && typeof node.value === "string") return node.value;
  if ("children" in node && Array.isArray(node.children)) {
    return node.children
      .map((c) => mdastToString(c as MdxPhrasingContent))
      .join("");
  }

  return "";
};

// Extract rich H1 heading content from MDX. Returns AST nodes only when H1 contains JSX elements.
const extractRichH1 = (content: string) => {
  try {
    const mdast = fromMarkdown(content, {
      extensions: [mdxjs()],
      mdastExtensions: [mdxFromMarkdown()],
      // biome-ignore lint/suspicious/noExplicitAny: mdast-util-from-markdown has type incompatibilities between versions
    } as any);

    const h1 = mdast.children.find(
      (node): node is Heading => node.type === "heading" && node.depth === 1,
    );

    if (!h1) return undefined;

    const children = h1.children as MdxPhrasingContent[];
    const hasJsx = children.some(isMdxJsxElement);

    // Extract all text content including from emphasis/strong/links
    const label = mdastToString(h1).trim();

    // Note: rich only contains MDAST nodes. RichText handles text and mdxJsxTextElement,
    // but markdown formatting (strong/emphasis/link) in H1 won't render styled.
    return hasJsx ? { label, rich: children as RootContent[] } : { label };
  } catch {
    return undefined;
  }
};

const isNavigationItem = (item: unknown): item is NavigationItem =>
  item !== undefined;

const toPosixPath = (filePath: string) =>
  filePath.split(path.win32.sep).join(path.posix.sep);

export type ResolvedNavigationInsertRule = Omit<
  NavigationInsertRule,
  "items"
> & { items: NavigationItem[] };

export type ResolvedNavigationRule =
  | NavigationModifyRule
  | NavigationRemoveRule
  | ResolvedNavigationInsertRule
  | NavigationSortRule
  | NavigationMoveRule;

export class NavigationResolver {
  private rootDir: string;
  private globPatterns: string[];
  private globFiles: string[] = [];
  private items: InputNavigationItem[] = [];
  private itemIndex = 0;

  constructor(config: ConfigWithMeta) {
    this.rootDir = config.__meta.rootDir;
    this.globPatterns = config.docs.files;
    this.items = config.navigation ?? [];
  }

  async initialize() {
    if (this.globFiles.length > 0) return;

    this.globFiles = await glob(this.globPatterns, {
      root: this.rootDir,
      ignore: ["**/node_modules/**", "**/.git/**", "**/dist/**"],
    }).then((files) => files.map(toPosixPath));
  }

  async resolve() {
    await this.initialize();

    const resolvedItems = await Promise.all(
      this.items.map((item) => this.resolveItem(item)),
    );

    return resolvedItems.filter(isNavigationItem);
  }

  async resolveRules(
    rules: NavigationRule[],
  ): Promise<ResolvedNavigationRule[]> {
    await this.initialize();

    return Promise.all(
      rules.map(async (rule) => {
        if (rule.type === "insert") {
          const items = await Promise.all(
            rule.items.map((item) => this.resolveItem(item)),
          ).then((items) => items.filter(isNavigationItem));

          return { ...rule, items };
        }
        return rule;
      }),
    );
  }

  private async resolveDoc(
    filePath: string,
    categoryLabel?: string,
  ): Promise<NavigationDoc | undefined> {
    const fileNoExt = toPosixPath(filePath).replace(/\.mdx?$/, "");

    const foundMatches = this.globFiles.find(
      (file) =>
        file.endsWith(`${fileNoExt}.md`) || file.endsWith(`${fileNoExt}.mdx`),
    );

    if (!foundMatches) {
      throw new Error(
        `File not found for document '${filePath}'. Navigation items of type 'doc' must point to a valid .md or .mdx file. Do you mean 'link' or 'custom-page'? Check navigation configuration documentation for more information: https://zudoku.dev/docs/configuration/navigation`,
      );
    }

    const { data, content } = await readFrontmatter(foundMatches);

    // Skip draft documents in production mode
    if (process.env.NODE_ENV !== "development" && data.draft === true) {
      return undefined;
    }

    const richH1 = extractRichH1(content);

    const label =
      data.navigation_label ??
      data.sidebar_label ??
      data.title ??
      richH1?.label ??
      extractTitleFromContent(content) ??
      filePath;

    const icon = data.navigation_icon ?? data.sidebar_icon;

    const doc = {
      type: "doc",
      file: filePath,
      label,
      icon,
      display: data.navigation_display,
      categoryLabel,
      path: fileNoExt,
      rich: richH1?.rich,
    } satisfies NavigationDoc;

    return doc;
  }

  private async resolveLink(
    file: string,
    categoryLabel?: string,
  ): Promise<NavigationCategoryLinkDoc | undefined> {
    const doc = await this.resolveDoc(file, categoryLabel);

    return doc
      ? {
          type: "doc",
          file,
          label: doc.label,
          categoryLabel,
          icon: doc.icon,
          path: doc.path,
        }
      : undefined;
  }

  private async resolveItemCategoryLinkDoc(
    item: string | InputNavigationCategoryLinkDoc,
    categoryLabel?: string,
  ): Promise<NavigationCategoryLink | undefined> {
    if (typeof item === "string") {
      return this.resolveLink(item, categoryLabel);
    }

    if (item.type === "link") {
      return { type: "link", to: item.to, label: item.label };
    }

    const doc = await this.resolveDoc(item.file, categoryLabel);
    return doc
      ? {
          ...item,
          label: doc.label,
          categoryLabel,
          icon: doc.icon,
          path: item.path ?? doc.path,
        }
      : undefined;
  }

  private async resolveNavigationItemDoc(
    item: string | InputNavigationDoc,
    categoryLabel?: string,
  ): Promise<NavigationDoc | undefined> {
    if (typeof item === "string") {
      return this.resolveDoc(item, categoryLabel);
    }

    const doc = await this.resolveDoc(item.file, categoryLabel);
    return doc ? { ...doc, ...item, path: item.path ?? doc.path } : undefined;
  }

  private async resolveItem(
    item: InputNavigationItem,
    categoryLabel?: string,
  ): Promise<NavigationItem | undefined> {
    if (typeof item === "string") {
      return this.resolveDoc(item, categoryLabel);
    }

    switch (item.type) {
      case "doc":
        return this.resolveNavigationItemDoc(item, categoryLabel);
      case "link":
      case "custom-page":
      case "section":
        return item;
      case "separator":
        return { ...item, label: `separator-${this.itemIndex++}` };
      case "filter":
        return { ...item, label: `filter-${this.itemIndex++}` };
      case "category": {
        const categoryItem = item;

        const items = (
          await Promise.all(
            categoryItem.items.map((subItem) =>
              this.resolveItem(subItem, categoryItem.label),
            ),
          )
        ).filter(isNavigationItem);

        const resolvedLink = categoryItem.link
          ? await this.resolveItemCategoryLinkDoc(
              categoryItem.link,
              categoryLabel,
            )
          : undefined;

        // A category link page gets the parent category's label. If the same
        // page is also listed as an item of this category, it keeps this
        // category's label like the item does, so the heading is the same
        // whichever of the two entries is matched.
        const isLinkAlsoItem =
          resolvedLink?.type === "doc" &&
          items.some(
            (subItem) =>
              subItem.type === "doc" &&
              joinUrl(subItem.path) === joinUrl(resolvedLink.path),
          );

        const link =
          isLinkAlsoItem && resolvedLink?.type === "doc"
            ? { ...resolvedLink, categoryLabel: categoryItem.label }
            : resolvedLink;

        // Filter out empty categories (no items and no link) in production
        if (
          process.env.NODE_ENV !== "development" &&
          items.length === 0 &&
          !link
        ) {
          return undefined;
        }

        return {
          ...categoryItem,
          items,
          link,
        };
      }
    }
  }
}
