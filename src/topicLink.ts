import { DiscourseApi } from './api';

export async function parseTopicIdInput(api: DiscourseApi, input: string): Promise<number | undefined> {
  const postMatch = /\/posts\/(\d+)/.exec(input);
  if (postMatch) {
    const post = await api.getPost(Number(postMatch[1]));
    const topicId = Number(post?.topic_id);
    return Number.isFinite(topicId) && topicId > 0 ? topicId : undefined;
  }
  const topicMatch = /\/t\/(?:[^/\s]+\/)?(\d+)/.exec(input);
  if (topicMatch) {
    return Number(topicMatch[1]);
  }
  if (/^\d+$/.test(input)) {
    return Number(input);
  }
  return undefined;
}
