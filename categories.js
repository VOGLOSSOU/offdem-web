// Content categories that can be blocked as a whole.
// Loaded by the service worker (importScripts), the popup and the block page.

const CATEGORIES = {
  adult: {
    id: 'adult',
    label: 'Adult content',

    // Major adult sites and their best-known mirrors. Subdomains are blocked too.
    domains: [
      // Tube sites
      'pornhub.com', 'pornhub.org', 'pornhubpremium.com', 'xvideos.com', 'xvideos2.com', 'xvideos.es',
      'xnxx.com', 'xnxx.tv', 'xhamster.com', 'xhamster.desi', 'xhamster2.com', 'xhamster3.com',
      'redtube.com', 'youporn.com', 'tube8.com', 'spankbang.com', 'eporner.com', 'beeg.com',
      'tnaflix.com', 'empflix.com', 'porn.com', 'txxx.com', 'hclips.com', 'hdzog.com', 'upornia.com',
      'vjav.com', 'motherless.com', 'heavy-r.com', 'sxyprn.com', 'porntrex.com', 'pornone.com',
      'hqporner.com', 'daftsex.com', '4tube.com', 'fuq.com', 'pornerbros.com', 'porndig.com',
      'ixxx.com', 'youjizz.com', 'sunporno.com', 'slutload.com', 'drtuber.com', 'nuvid.com',
      'keezmovies.com', 'extremetube.com', 'spankwire.com', 'porn300.com', 'pornktube.com',
      'anysex.com', 'vporn.com', 'alohatube.com', '3movs.com', 'porngo.com', 'perfectgirls.net',
      'sexvid.xxx', 'xxxbunker.com', 'yespornplease.com', 'tubegalore.com', 'pornmd.com',
      'thumbzilla.com', 'efukt.com', 'xbabe.com', 'gotporn.com', 'porntube.com', 'pornoxo.com',
      'fapster.xxx', 'pornhat.com', 'okxxx1.com', 'tubepornclassic.com', 'xozilla.com',
      'pornid.xxx', 'bellesa.co', 'xmoviesforyou.com', 'netfapx.com', 'whoreshub.com',
      // Images, GIFs and leaks
      'erome.com', 'redgifs.com', 'imagefap.com', 'fapello.com', 'thothub.to', 'coomer.su',
      'kemono.su', 'scrolller.com', 'nudostar.com', 'fapopedia.net', 'sexy-egirls.com',
      // Cams and creator platforms
      'onlyfans.com', 'fansly.com', 'chaturbate.com', 'stripchat.com', 'bongacams.com', 'cam4.com',
      'myfreecams.com', 'livejasmin.com', 'camsoda.com', 'flirt4free.com', 'imlive.com',
      'streamate.com', 'xhamsterlive.com', 'manyvids.com', 'clips4sale.com', 'iwantclips.com',
      // Studios
      'brazzers.com', 'realitykings.com', 'bangbros.com', 'naughtyamerica.com', 'mofos.com',
      'digitalplayground.com', 'teamskeet.com', 'vixen.com', 'tushy.com', 'blacked.com',
      'deeper.com', 'evilangel.com', 'kink.com', 'playboy.com', 'metart.com', 'puretaboo.com',
      // Drawn content and stories
      'nhentai.net', 'hentaihaven.xxx', 'hanime.tv', 'rule34.xxx', 'rule34.paheal.net', 'e621.net',
      'gelbooru.com', 'sankakucomplex.com', 'literotica.com', 'f95zone.to'
    ],

    // Blocked when they appear anywhere in a site's address (domain name only, not the path).
    // Chosen to avoid false positives: "sex" alone would block sites like essex.ac.uk.
    keywords: [
      'porn', 'xxx', 'hentai', 'nsfw', 'sexcam', 'camgirl', 'xvideos', 'xnxx', 'xhamster',
      'spankbang', 'chaturbate', 'stripchat', 'onlyfans', 'redtube', 'youjizz'
    ],

    // Forces SafeSearch on search engines while the category is blocked
    safeSearch: true,

    messages: [
      'The urge will pass. It always does. You are stronger than it.',
      'Every time you close this tab, the habit gets weaker.',
      'You decided to quit. Keep the promise you made to yourself.',
      'Get up, drink some water, move a little. This moment will pass.',
      'You are not missing anything here. Go do something you will be proud of.'
    ]
  }
};

// Matches a hostname against a category's domains (and their subdomains) and keywords
function hostMatchesCategory(hostname, category) {
  return category.domains.some(d => hostname === d || hostname.endsWith('.' + d))
    || category.keywords.some(k => hostname.includes(k));
}

// Conditions for declarativeNetRequest rules that force SafeSearch. Chrome skips a
// redirect whose result is the same URL, so once the parameter is set it can't loop.
function safeSearchRuleConditions() {
  return [
    { regexFilter: '^https?://(www\\.)?google\\.[a-z.]+/search', param: { key: 'safe', value: 'active' } },
    { regexFilter: '^https?://(www\\.)?bing\\.com/(images/|videos/)?search', param: { key: 'adlt', value: 'strict' } },
    { regexFilter: '^https?://(html\\.|www\\.)?duckduckgo\\.com/', param: { key: 'kp', value: '1' } }
  ];
}
