'use strict';
// Offline stand-ins used when TUBELINE_MOCK=1 is set. For development and screenshots only.
const CHANNELS = ['Northlight Studio', 'Quiet Kitchen', 'Pixel and Pine', 'Daily Sketch', 'Trail Notes'];
const TITLES = [
  'Slow-baked bread for beginners',
  'A week of sketching on the train',
  'How tiny pixel worlds are built',
  'Walking the coast path in autumn',
  'Ten minute pasta that actually works',
  'Why old maps still matter',
  'Building a desk from one plank',
  'Field recording: morning in the woods',
  'The quiet joy of a clean workflow',
  'Learning to draw hands in 30 days',
  'Small kitchens, big ideas',
  'Sunrise timelapse from the ridge',
];
const DURATIONS = ['12:34', '8:05', '21:47', '1:02:10', '5:19', '14:22', '9:58', '36:40'];

function videos(n, offset = 0) {
  return Array.from({ length: n }, (_, i) => {
    const k = i + offset;
    return {
      id: `mock${String(k).padStart(7, '0')}`,
      title: TITLES[k % TITLES.length],
      channel: CHANNELS[k % CHANNELS.length],
      published: new Date(Date.now() - (k + 1) * 36 * 3600 * 1000).toISOString(),
      duration: DURATIONS[k % DURATIONS.length],
    };
  });
}

const youtube = {
  feed: async () => ({ videos: videos(16), next: null }),
  liked: async (page) => ({ videos: videos(8, page ? 20 : 4), next: page ? null : 'p2' }),
  search: async (q, page) => ({ videos: videos(10, page ? 30 : 2), next: page ? null : 'p2' }),
  playlists: async () => [
    { id: 'PLmock000000000001', title: 'Weekend cooking', count: 14 },
    { id: 'PLmock000000000002', title: 'Drawing practice', count: 31 },
    { id: 'PLmock000000000003', title: 'Long walks', count: 6 },
  ],
  playlistItems: async () => ({ videos: videos(9, 6), next: null }),
  me: async () => ({ name: 'Sample User', avatar: '' }),
  clearCache() {},
};

const oauth = {
  isSignedIn: () => true,
  signIn: async () => {},
  cancelSignIn() {},
  signOut: async () => {},
};

module.exports = { youtube, oauth };
