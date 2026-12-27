import emojiAliasData from './emoji-aliases.json';

// Discourse 的 /emojis.json 只返回规范名，旧短码（如 :smile:、:thumbsup:）不在其中；
// 别名表来自 MIT 许可的 discourse-emojis 数据（dist/aliases.json）。
const EMOJI_ALIASES = emojiAliasData as Record<string, string[]>;

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly messages: string[],
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface AuthHeadersProvider {
  headers(): Record<string, string>;
}

export interface CategoryChoice {
  id: number;
  name: string;
  label: string;
  color?: string;
  permission?: number | null;
  minTags: number;
}

export interface TagOption {
  name: string;
  count: number;
  id?: number;
}

export type HashtagType = 'category' | 'tag' | 'channel';

export interface HashtagOption {
  type: HashtagType;
  ref: string;
  slug: string;
  text: string;
  relativeUrl: string;
  id?: number;
  styleType?: string;
  icon?: string;
  emoji?: string;
  colors: string[];
  description?: string;
  secondaryText?: string;
}

export interface TagSearchResult {
  tags: TagOption[];
  requiredTagGroup?: { name: string; minCount: number };
}

export interface CreatedTopic {
  postId: number;
  topicId: number;
  url: string;
}

export interface CreatedReply {
  postId: number;
  topicId: number;
  postNumber?: number;
  url: string;
}

export interface TopicMeta {
  title: string;
  slug?: string;
  categoryId?: number;
  tags: string[];
  firstPost: { id: number; raw?: string };
}

export interface TopicPost {
  id: number;
  postNumber: number;
  username: string;
  name?: string;
  avatarTemplate?: string;
  createdAt?: string;
  cooked: string;
  likeCount: number;
}

export interface TopicReply {
  id: number;
  topicId: number;
  postNumber: number;
  raw?: string;
}

export interface TopicPage {
  topicId: number;
  title: string;
  slug?: string;
  categoryId?: number;
  tags: string[];
  postsCount: number;
  posts: TopicPost[];
}

export interface MyTopic {
  id: number;
  title: string;
  createdAt?: string;
}

export interface UploadResult {
  shortUrl: string;
}

export interface EmojiEntry {
  name: string;
  url: string;
}

export interface EmojiGroup {
  id: string;
  emojis: EmojiEntry[];
}

export interface EmojiCatalog {
  groups: EmojiGroup[];
  favorites: EmojiEntry[];
  urls: Map<string, string>;
  aliases: Record<string, string[]>;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  json?: unknown;
  form?: FormData;
}

const USER_AGENT = 'vscode-shuiyuan/0.1.0';

export class DiscourseApi {
  private categoriesPromise?: Promise<CategoryChoice[]>;
  private emojiCatalogPromise?: Promise<EmojiCatalog>;
  private hashtagCache = new Map<string, { at: number; item?: HashtagOption }>();

  constructor(
    private readonly getSiteUrl: () => string,
    private readonly auth: AuthHeadersProvider,
    private readonly log: (message: string) => void,
  ) {}

  private get site(): string {
    return this.getSiteUrl();
  }

  invalidateCaches(): void {
    this.categoriesPromise = undefined;
    this.emojiCatalogPromise = undefined;
    this.hashtagCache.clear();
  }

  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': USER_AGENT,
      ...this.auth.headers(),
    };

    let body: FormData | string | undefined;
    if (options.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.json);
    } else if (options.form) {
      body = options.form;
    }

    const method = options.method ?? (body ? 'POST' : 'GET');

    let response: Response;
    try {
      response = await fetch(`${this.site}${path}`, { method, headers, body: body as never });
    } catch (error) {
      throw new ApiError(0, [], `无法连接水源：${error instanceof Error ? error.message : String(error)}`);
    }

    const text = await response.text();
    let data: unknown;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = undefined;
      }
    }

    if (!response.ok) {
      const errors = Array.isArray((data as { errors?: unknown })?.errors)
        ? ((data as { errors: unknown[] }).errors.map(String))
        : [];
      this.log(`${method} ${path} -> HTTP ${response.status}${errors.length ? `：${errors.join('；')}` : ''}`);
      throw new ApiError(response.status, errors, errors.join('；') || `请求失败（HTTP ${response.status}）`);
    }

    return data as T;
  }

  async getCurrentUser(): Promise<{ username?: string } | undefined> {
    try {
      const data = await this.request<{ current_user?: { username?: string } }>('/session/current.json');
      return data?.current_user;
    } catch {
      return undefined;
    }
  }

  async getCategories(force = false): Promise<CategoryChoice[]> {
    if (force || !this.categoriesPromise) {
      this.categoriesPromise = this.fetchCategories().catch((error) => {
        this.categoriesPromise = undefined;
        throw error;
      });
    }
    return this.categoriesPromise;
  }

  private async fetchCategories(): Promise<CategoryChoice[]> {
    const data = await this.request<{
      categories?: Array<{
        id: number;
        name: string;
        color?: string;
        permission?: number | null;
        parent_category_id?: number;
        minimum_required_tags?: number;
      }>;
    }>('/site.json');
    const categories = Array.isArray(data?.categories) ? data.categories : [];
    const byId = new Map<number, string>();
    for (const category of categories) {
      byId.set(Number(category.id), String(category.name ?? ''));
    }
    const choices: CategoryChoice[] = [];
    for (const category of categories) {
      const id = Number(category.id);
      if (!Number.isFinite(id)) {
        continue;
      }
      const name = String(category.name ?? '');
      const parentName = category.parent_category_id ? byId.get(Number(category.parent_category_id)) : undefined;
      choices.push({
        id,
        name,
        label: parentName ? `${parentName} / ${name}` : name,
        color: normalizeHexColor(category.color),
        permission:
          category.permission === null
            ? null
            : typeof category.permission === 'number' && Number.isFinite(category.permission)
              ? category.permission
              : undefined,
        minTags: Number(category.minimum_required_tags) || 0,
      });
    }
    return choices.sort((a, b) => a.label.localeCompare(b.label, 'zh-Hans-CN'));
  }

  async searchHashtags(term: string): Promise<HashtagOption[]> {
    const params = new URLSearchParams();
    params.set('term', term);
    appendHashtagOrders(params);
    const data = await this.request<{ results?: unknown[] }>(`/hashtags/search.json?${params.toString()}`);
    const results: HashtagOption[] = [];
    const seen = new Set<string>();
    for (const raw of Array.isArray(data?.results) ? data.results : []) {
      const item = parseHashtagOption(raw);
      if (!item) {
        continue;
      }
      const key = `${item.type}:${item.ref.toLowerCase()}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      results.push(item);
    }
    return results;
  }

  async resolveHashtags(slugs: string[]): Promise<Map<string, HashtagOption>> {
    const keys = [...new Set(slugs.map((slug) => slug.trim().toLowerCase()).filter(Boolean))];
    if (keys.length === 0) {
      return new Map();
    }
    const now = Date.now();
    const missing = keys.filter((key) => {
      const cached = this.hashtagCache.get(key);
      return !cached || now - cached.at >= HASHTAG_CACHE_TTL_MS;
    });
    if (missing.length > 0) {
      const params = new URLSearchParams();
      for (const slug of missing) {
        params.append('slugs[]', slug);
      }
      appendHashtagOrders(params);
      const data = await this.request<Record<string, unknown>>(`/hashtags?${params.toString()}`);
      const byRef = new Map<string, HashtagOption>();
      for (const type of HASHTAG_ORDERS) {
        const list = Array.isArray(data?.[type]) ? (data[type] as unknown[]) : [];
        for (const raw of list) {
          const item = parseHashtagOption(raw, type);
          if (item) {
            byRef.set(item.ref.toLowerCase(), item);
          }
        }
      }
      const at = Date.now();
      for (const key of missing) {
        this.hashtagCache.set(key, { at, item: byRef.get(key) });
      }
      if (this.hashtagCache.size > HASHTAG_CACHE_LIMIT) {
        const overflow = this.hashtagCache.size - HASHTAG_CACHE_LIMIT;
        let removed = 0;
        for (const key of this.hashtagCache.keys()) {
          if (removed >= overflow) {
            break;
          }
          this.hashtagCache.delete(key);
          removed += 1;
        }
      }
    }
    const resolved = new Map<string, HashtagOption>();
    for (const key of keys) {
      const item = this.hashtagCache.get(key)?.item;
      if (item) {
        resolved.set(key, item);
      }
    }
    return resolved;
  }

  // 按分类获取可用标签：服务端按分类限制过滤，必选标签组未满足时只返回必选组的标签，
  // 并通过 required_tag_group 告知组名与最少数量；不传 limit 以取回完整候选。
  async searchTags(input: {
    categoryId?: number;
    selectedTags: string[];
    selectedTagIds?: number[];
  }): Promise<TagSearchResult> {
    const params = new URLSearchParams();
    params.set('filterForInput', 'true');
    if (input.categoryId) {
      params.set('categoryId', String(input.categoryId));
    }
    const ids =
      input.selectedTagIds && input.selectedTagIds.length === input.selectedTags.length
        ? input.selectedTagIds
        : undefined;
    if (ids) {
      for (const id of ids) {
        params.append('selected_tag_ids[]', String(id));
      }
    } else {
      for (const name of input.selectedTags) {
        params.append('selected_tags[]', name);
      }
    }
    const data = await this.request<{
      results?: unknown[];
      required_tag_group?: { name?: unknown; min_count?: unknown };
    }>(`/tags/filter/search?${params.toString()}`);

    const tags: TagOption[] = [];
    const seen = new Set<string>();
    for (const item of Array.isArray(data?.results) ? data.results : []) {
      const record = item as { id?: unknown; name?: unknown; text?: unknown; count?: unknown } | undefined;
      const rawName = [record?.name, record?.text, typeof record?.id === 'string' ? record.id : undefined].find(
        (value): value is string => typeof value === 'string' && value.trim() !== '',
      );
      if (!rawName) {
        continue;
      }
      const name = rawName.trim();
      if (seen.has(name)) {
        continue;
      }
      seen.add(name);
      const tag: TagOption = { name, count: Number(record?.count) || 0 };
      if (typeof record?.id === 'number' && Number.isFinite(record.id) && record.id > 0) {
        tag.id = record.id;
      }
      tags.push(tag);
    }
    tags.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));

    const group = data?.required_tag_group;
    const groupName = typeof group?.name === 'string' ? group.name.trim() : '';
    const minCount = Number(group?.min_count) || 0;
    return {
      tags,
      requiredTagGroup: groupName && minCount > 0 ? { name: groupName, minCount } : undefined,
    };
  }

  async getEmojiCatalog(): Promise<EmojiCatalog> {
    if (!this.emojiCatalogPromise) {
      this.emojiCatalogPromise = this.fetchEmojiCatalog().catch((error) => {
        this.emojiCatalogPromise = undefined;
        throw error;
      });
    }
    return this.emojiCatalogPromise;
  }

  async getEmojis(): Promise<Map<string, string>> {
    return (await this.getEmojiCatalog()).urls;
  }

  private async fetchEmojiCatalog(): Promise<EmojiCatalog> {
    const data = await this.request<Record<string, unknown>>('/emojis.json');
    const urls = new Map<string, string>();
    const groups: EmojiGroup[] = [];
    const favorites: EmojiEntry[] = [];

    const collect = (value: unknown): EmojiEntry[] => {
      const entries: EmojiEntry[] = [];
      const seen = new Set<string>();
      const add = (name: unknown, url: unknown): void => {
        if (typeof name !== 'string' || typeof url !== 'string') {
          return;
        }
        const key = name.replace(/^:+|:+$/g, '');
        if (key && url && !seen.has(key)) {
          seen.add(key);
          entries.push({ name: key, url });
        }
      };
      if (Array.isArray(value)) {
        for (const emoji of value) {
          const record = emoji as { name?: unknown; url?: unknown } | undefined;
          add(record?.name, record?.url);
        }
      } else if (value && typeof value === 'object') {
        for (const [name, url] of Object.entries(value as Record<string, unknown>)) {
          add(name, url);
        }
      }
      return entries;
    };

    for (const [id, value] of Object.entries(data ?? {})) {
      const entries = collect(value);
      for (const entry of entries) {
        if (!urls.has(entry.name)) {
          urls.set(entry.name, entry.url);
        }
      }
      if (id === 'favorites') {
        favorites.push(...entries);
      } else if (entries.length > 0) {
        groups.push({ id, emojis: entries });
      }
    }

    // 同名别名可能互相指向，多轮解析直到稳定（最多 3 轮）
    for (let round = 0; round < 3; round += 1) {
      let added = false;
      for (const [name, aliases] of Object.entries(EMOJI_ALIASES)) {
        const url = urls.get(name);
        if (!url || !Array.isArray(aliases)) {
          continue;
        }
        for (const alias of aliases) {
          if (typeof alias !== 'string' || !alias || urls.has(alias)) {
            continue;
          }
          urls.set(alias, url);
          added = true;
        }
      }
      if (!added) {
        break;
      }
    }

    return { groups, favorites, urls, aliases: EMOJI_ALIASES };
  }

  async createTopic(input: { title: string; raw: string; categoryId?: number; tags: string[] }): Promise<CreatedTopic> {
    const payload: Record<string, unknown> = { title: input.title, raw: input.raw };
    if (input.categoryId) {
      payload.category = input.categoryId;
    }
    if (input.tags.length > 0) {
      payload.tags = input.tags;
    }
    const data = await this.request<{ id?: number; topic_id?: number; topic_slug?: string }>('/posts.json', {
      method: 'POST',
      json: payload,
    });
    const postId = Number(data?.id);
    const topicId = Number(data?.topic_id);
    if (!postId || !topicId) {
      throw new ApiError(0, [], '水源返回的数据缺少帖子 ID');
    }
    const slug = data?.topic_slug ? String(data.topic_slug) : '';
    return {
      postId,
      topicId,
      url: `${this.site}/t/${slug ? `${encodeURIComponent(slug)}/` : ''}${topicId}`,
    };
  }

  async createReply(input: { topicId: number; raw: string; replyToPostNumber?: number }): Promise<CreatedReply> {
    const payload: Record<string, unknown> = { topic_id: input.topicId, raw: input.raw };
    if (input.replyToPostNumber) {
      payload.reply_to_post_number = input.replyToPostNumber;
    }
    const data = await this.request<{
      id?: number;
      topic_id?: number;
      topic_slug?: string;
      post_number?: number;
    }>('/posts.json', {
      method: 'POST',
      json: payload,
    });
    const postId = Number(data?.id);
    if (!postId) {
      throw new ApiError(0, [], '水源返回的数据缺少帖子 ID');
    }
    const topicId = Number(data?.topic_id) || input.topicId;
    const slug = data?.topic_slug ? `${encodeURIComponent(String(data.topic_slug))}/` : '';
    const base = `${this.site}/t/${slug}${topicId}`;
    const postNumber = Number(data?.post_number);
    return {
      postId,
      topicId,
      postNumber: Number.isFinite(postNumber) && postNumber > 0 ? postNumber : undefined,
      url: Number.isFinite(postNumber) && postNumber > 0 ? `${base}/${postNumber}` : base,
    };
  }

  async updatePost(postId: number, raw: string): Promise<void> {
    await this.request(`/posts/${postId}.json`, { method: 'PUT', json: { post: { raw } } });
  }

  async updateTopic(topicId: number, meta: { title?: string; categoryId?: number; tags?: string[] }): Promise<void> {
    const payload: Record<string, unknown> = {};
    if (meta.title) {
      payload.title = meta.title;
    }
    if (meta.categoryId) {
      payload.category_id = meta.categoryId;
    }
    if (meta.tags) {
      payload.tags = meta.tags;
    }
    if (Object.keys(payload).length === 0) {
      return;
    }
    await this.request(`/t/${topicId}.json`, { method: 'PUT', json: payload });
  }

  async getTopic(topicId: number): Promise<TopicMeta> {
    const data = await this.request<{
      title?: string;
      slug?: string;
      category_id?: number;
      tags?: string[];
      post_stream?: { posts?: Array<{ id?: number; raw?: string }> };
    }>(`/t/${topicId}.json`);
    const first = data?.post_stream?.posts?.[0];
    if (!first?.id) {
      throw new ApiError(404, [], '未找到该主题');
    }
    const firstPostId = Number(first.id);
    let raw = typeof first.raw === 'string' ? first.raw : undefined;
    if (raw === undefined) {
      try {
        const post = await this.request<{ raw?: string }>(`/posts/${firstPostId}.json`);
        if (typeof post?.raw === 'string') {
          raw = post.raw;
        }
      } catch {
        // 无权读取正文时保留 undefined，由调用方提示
      }
    }
    return {
      title: String(data?.title ?? ''),
      slug: data?.slug ? String(data.slug) : undefined,
      categoryId: data?.category_id ? Number(data.category_id) : undefined,
      tags: normalizeTopicTags(data?.tags),
      firstPost: { id: firstPostId, raw },
    };
  }

  async getTopicPage(topicId: number, page = 1): Promise<TopicPage> {
    const data = await this.request<{
      id?: number;
      title?: string;
      slug?: string;
      category_id?: number;
      tags?: string[];
      posts_count?: number;
      post_stream?: {
        posts?: Array<{
          id?: number;
          post_number?: number;
          username?: string;
          name?: string;
          avatar_template?: string;
          created_at?: string;
          cooked?: string;
          like_count?: number;
        }>;
      };
    }>(`/t/${topicId}.json?page=${page}`);

    const posts: TopicPost[] = [];
    for (const post of data?.post_stream?.posts ?? []) {
      const id = Number(post?.id);
      const postNumber = Number(post?.post_number);
      const cooked = typeof post?.cooked === 'string' ? post.cooked : '';
      if (!id || !postNumber || !cooked) {
        continue;
      }
      posts.push({
        id,
        postNumber,
        username: String(post.username ?? ''),
        name: typeof post.name === 'string' ? post.name : undefined,
        avatarTemplate: typeof post.avatar_template === 'string' ? post.avatar_template : undefined,
        createdAt: typeof post.created_at === 'string' ? post.created_at : undefined,
        cooked,
        likeCount: Number(post.like_count) || 0,
      });
    }

    return {
      topicId: Number(data?.id) || topicId,
      title: String(data?.title ?? '').trim() || `主题 ${topicId}`,
      slug: typeof data?.slug === 'string' ? data.slug : undefined,
      categoryId: Number(data?.category_id) || undefined,
      tags: normalizeTopicTags(data?.tags),
      postsCount: Number(data?.posts_count) || posts.length,
      posts,
    };
  }

  async getPost(postId: number): Promise<{ topic_id?: number; raw?: string }> {
    return this.request<{ topic_id?: number; raw?: string }>(`/posts/${postId}.json`);
  }

  async getPostByNumber(topicId: number, postNumber: number): Promise<TopicReply> {
    const data = await this.request<{
      id?: number;
      topic_id?: number;
      post_number?: number;
      raw?: string;
    }>(`/posts/by_number/${topicId}/${postNumber}.json`);
    const id = Number(data?.id);
    if (!Number.isFinite(id) || id <= 0) {
      throw new ApiError(404, [], '未找到该楼层');
    }
    const resolvedNumber = Number(data?.post_number);
    return {
      id,
      topicId: Number(data?.topic_id) || topicId,
      postNumber: Number.isFinite(resolvedNumber) && resolvedNumber > 0 ? resolvedNumber : postNumber,
      raw: typeof data?.raw === 'string' ? data.raw : undefined,
    };
  }

  async listMyTopics(username: string): Promise<MyTopic[]> {
    const encoded = encodeURIComponent(username);
    try {
      const data = await this.request<{ topic_list?: { topics?: unknown[] }; topics?: unknown[] }>(`/topics/created-by/${encoded}.json`);
      return mapTopics(data?.topic_list?.topics ?? data?.topics ?? []);
    } catch (error) {
      if (!(error instanceof ApiError) || (error.status !== 404 && error.status !== 403)) {
        throw error;
      }
      const data = await this.request<{ topics?: unknown[]; user_actions?: unknown[] }>(`/u/${encoded}/activity/topics.json`);
      return mapTopics(data?.topics ?? data?.user_actions ?? []);
    }
  }

  async uploadFile(bytes: Uint8Array, fileName: string, mime: string): Promise<UploadResult> {
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const form = new FormData();
    form.append('file', new Blob([buffer], { type: mime }), fileName);
    form.append('upload_type', 'composer');
    form.append('type', 'composer');
    const data = await this.request<{ short_url?: string; url?: string; markdown?: string }>('/uploads.json', {
      method: 'POST',
      form,
    });
    if (data?.short_url) {
      return { shortUrl: String(data.short_url) };
    }
    const markdown = String(data?.markdown ?? '');
    const match = /\((upload:\/\/[^)]+)\)/.exec(markdown);
    if (match) {
      return { shortUrl: match[1] };
    }
    if (data?.url) {
      return { shortUrl: String(data.url) };
    }
    throw new ApiError(0, [], '上传成功但未返回文件链接');
  }

  async fetchUpload(url: string): Promise<{ bytes: Uint8Array; mime: string }> {
    let target: URL;
    try {
      target = new URL(url);
    } catch {
      throw new ApiError(0, [], '图片地址无效');
    }
    if (
      target.origin !== new URL(this.site).origin ||
      (!target.pathname.startsWith('/uploads/') && !target.pathname.startsWith('/secure-uploads/'))
    ) {
      throw new ApiError(0, [], '仅支持下载水源站点的上传图片');
    }
    let response: Response;
    try {
      response = await fetch(url, {
        headers: { Accept: 'image/*', 'User-Agent': USER_AGENT, ...this.auth.headers() },
      });
    } catch (error) {
      throw new ApiError(0, [], `图片下载失败：${error instanceof Error ? error.message : String(error)}`);
    }
    if (!response.ok) {
      throw new ApiError(response.status, [], `图片下载失败（HTTP ${response.status}）`);
    }
    return {
      bytes: new Uint8Array(await response.arrayBuffer()),
      mime: response.headers.get('content-type') || '',
    };
  }

  async revokeKey(): Promise<void> {
    try {
      await this.request('/user-api-key/revoke', { method: 'POST' });
    } catch (error) {
      this.log(`吊销 API Key 失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

const HASHTAG_ORDERS: HashtagType[] = ['category', 'tag', 'channel'];
const HASHTAG_CACHE_TTL_MS = 5 * 60_000;
const HASHTAG_CACHE_LIMIT = 500;

function appendHashtagOrders(params: URLSearchParams): void {
  for (const order of HASHTAG_ORDERS) {
    params.append('order[]', order);
  }
}

function normalizeHashtagType(value: unknown): HashtagType | undefined {
  return value === 'category' || value === 'tag' || value === 'channel' ? value : undefined;
}

function parseHashtagOption(raw: unknown, fallbackType?: HashtagType): HashtagOption | undefined {
  if (!raw || typeof raw !== 'object') {
    return undefined;
  }
  const record = raw as Record<string, unknown>;
  const type = normalizeHashtagType(record.type) ?? fallbackType;
  const ref = typeof record.ref === 'string' ? record.ref.trim() : '';
  const slug = typeof record.slug === 'string' ? record.slug.trim() : '';
  const text = typeof record.text === 'string' ? record.text.trim() : '';
  const relativeUrl = typeof record.relative_url === 'string' ? record.relative_url.trim() : '';
  if (!type || !ref || !text || !relativeUrl) {
    return undefined;
  }
  const colors = Array.isArray(record.colors)
    ? record.colors.map((color) => normalizeHexColor(color)).filter((color): color is string => Boolean(color))
    : [];
  const id = Number(record.id);
  const description = typeof record.description === 'string' ? record.description.trim() : '';
  const secondaryText = typeof record.secondary_text === 'string' ? record.secondary_text.trim() : '';
  return {
    type,
    ref,
    slug: slug || ref,
    text,
    relativeUrl,
    id: Number.isFinite(id) && id > 0 ? id : undefined,
    styleType: typeof record.style_type === 'string' && record.style_type ? record.style_type : undefined,
    icon: typeof record.icon === 'string' && record.icon ? record.icon : undefined,
    emoji: typeof record.emoji === 'string' && record.emoji ? record.emoji : undefined,
    colors,
    description: description || undefined,
    secondaryText: secondaryText || undefined,
  };
}

function normalizeHexColor(value: unknown): string | undefined {
  const text = typeof value === 'string' ? value.trim().replace(/^#/, '') : '';
  return /^(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(text) ? text : undefined;
}

function normalizeTopicTags(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const names: string[] = [];
  for (const item of value) {
    if (typeof item === 'string') {
      names.push(item);
    } else if (item && typeof item === 'object') {
      const record = item as { name?: unknown; slug?: unknown };
      const name = typeof record.name === 'string' && record.name.trim()
        ? record.name
        : typeof record.slug === 'string' ? record.slug : '';
      if (name) {
        names.push(name);
      }
    }
  }
  return names.map((name) => name.trim()).filter(Boolean);
}

function mapTopics(items: unknown[]): MyTopic[] {
  const topics: MyTopic[] = [];
  for (const item of items ?? []) {
    const record = item as { id?: unknown; topic_id?: unknown; title?: unknown; created_at?: unknown };
    const id = Number(record?.id ?? record?.topic_id);
    const title = String(record?.title ?? '');
    if (Number.isFinite(id) && id > 0 && title) {
      topics.push({ id, title, createdAt: record?.created_at ? String(record.created_at) : undefined });
    }
  }
  return topics;
}
