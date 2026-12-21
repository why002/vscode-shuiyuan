import { DiscourseApi } from './api';

export interface TopicTarget {
  topicId: number;
  postNumber?: number;
}

export async function parseTopicTargetInput(
  api: DiscourseApi,
  input: string,
): Promise<TopicTarget | undefined> {
  const text = input.trim();
  const postMatch = /\/posts\/(\d+)/.exec(text);
  if (postMatch) {
    const post = await api.getPost(Number(postMatch[1]));
    const topicId = Number(post?.topic_id);
    return Number.isFinite(topicId) && topicId > 0 ? { topicId } : undefined;
  }
  const pathMatch = /\/t\/([^?#\s]+)/.exec(text);
  if (pathMatch) {
    const segments = pathMatch[1].split('/').filter(Boolean);
    const topicIndex = segments[0] && /^\d+$/.test(segments[0]) ? 0 : 1;
    const topicId = Number(segments[topicIndex]);
    if (Number.isFinite(topicId) && topicId > 0) {
      const next = segments[topicIndex + 1];
      const postNumber = next && /^\d+$/.test(next) ? Number(next) : undefined;
      return { topicId, postNumber: postNumber && postNumber > 0 ? postNumber : undefined };
    }
  }
  const pairMatch = /^\/?(\d+)\s*\/\s*(\d+)\/?$/.exec(text);
  if (pairMatch) {
    const topicId = Number(pairMatch[1]);
    const postNumber = Number(pairMatch[2]);
    if (topicId > 0) {
      return { topicId, postNumber: postNumber > 0 ? postNumber : undefined };
    }
  }
  if (/^\d+$/.test(text)) {
    return { topicId: Number(text) };
  }
  return undefined;
}

export async function parseTopicIdInput(api: DiscourseApi, input: string): Promise<number | undefined> {
  return (await parseTopicTargetInput(api, input))?.topicId;
}
