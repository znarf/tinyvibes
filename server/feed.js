// RSS, RDF, Atom or JSON Feed, given as JSON Feed 1.1 (SWA 8.5, RWA 11). The XML ones are read by rss-parser.
import Parser from 'rss-parser';
// rss-parser's own HTML to text (tags stripped, entities decoded), the one behind its `contentSnippet`.
import utils from 'rss-parser/lib/utils.js';

const VERSION = 'https://jsonfeed.org/version/1.1';

// Media RSS's pictures, which rss-parser leaves out unless asked.
const parser = new Parser({
  customFields: {
    item: [
      ['media:content', 'mediaContent', { keepArray: true }],
      ['media:thumbnail', 'mediaThumbnail', { keepArray: true }],
    ],
  },
});

export async function toJsonFeed(text, url) {
  const trimmed = text.trimStart();
  return trimmed.startsWith('{') ? fromJson(JSON.parse(trimmed), url) : fromXml(await parser.parseString(trimmed), url);
}

function fromXml(feed, url) {
  return clean({
    version: VERSION,
    title: plain(feed.title),
    home_page_url: web(feed.link, url),
    feed_url: url,
    description: plain(feed.description),
    icon: web(feed.image?.url, url),
    items: feed.items
      .map((item) => {
        const link = web(item.link, url);
        const id = item.guid || item.id || link;
        if (!id) return null;
        const html = item['content:encoded'] || item.content || item.summary;
        const enclosure = item.enclosure?.type && web(item.enclosure.url, url);
        const author = item.creator || item.author;
        return clean({
          id: String(id),
          url: link,
          title: plain(item.title),
          summary: (item.contentSnippet || plain(html))?.replace(/\s+/g, ' ').slice(0, 500) || undefined,
          content_html: html,
          date_published: date(item.isoDate ?? item.pubDate),
          image: web(imageOf(item), url),
          authors: typeof author === 'string' && author ? [{ name: author }] : undefined,
          tags: list((item.categories ?? []).map((tag) => (typeof tag === 'string' ? tag : tag?._)?.trim())),
          attachments: enclosure ? [{ url: enclosure, mime_type: item.enclosure.type }] : undefined,
        });
      })
      .filter(Boolean),
  });
}

/** An item's picture: Media RSS's, else an image enclosure, else a podcast episode's. */
function imageOf(item) {
  const media = [item.mediaContent, item.mediaThumbnail]
    .flat()
    .map((m) => m?.$)
    .find((m) => m?.url && (!m.medium || m.medium === 'image'));
  if (media) return media.url;
  if (item.enclosure?.type?.startsWith('image/')) return item.enclosure.url;
  return item.itunes?.image;
}

function fromJson(feed, url) {
  if (!Array.isArray(feed?.items)) throw new Error('Not a feed');
  const items = feed.items
    .filter((item) => item && typeof item === 'object')
    .map((item) => {
      const link = web(item.url, url);
      const id = String(item.id ?? link ?? '');
      return id && clean({ ...item, id, url: link, date_published: date(item.date_published) });
    })
    .filter(Boolean);
  return clean({ ...feed, version: VERSION, home_page_url: web(feed.home_page_url, url), items });
}

const clean = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value != null));

const list = (values) => {
  const kept = values.filter(Boolean);
  return kept.length ? kept : undefined;
};

function web(address, base) {
  if (typeof address !== 'string' || !address) return undefined;
  const url = URL.parse(address, base);
  return url && /^https?:$/.test(url.protocol) ? url.href : undefined;
}

function date(value) {
  const parsed = value ? new Date(value) : null;
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : undefined;
}

function plain(html) {
  return typeof html === 'string' ? utils.getSnippet(html).replace(/\s+/g, ' ') || undefined : undefined;
}
