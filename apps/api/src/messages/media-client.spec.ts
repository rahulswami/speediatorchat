import { whatsAppClient } from '@speediator/whatsapp';

describe('WhatsAppClient.downloadMedia', () => {
  afterEach(() => jest.restoreAllMocks());

  function mockFetch(mediaUrl: string) {
    return jest.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('graph.facebook.com')) {
        return new Response(JSON.stringify({ url: mediaUrl, mime_type: 'image/jpeg', file_size: 3 }), { status: 200 });
      }
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/jpeg' } });
    });
  }

  it("looks up Meta's short-lived URL, then downloads the file with the token", async () => {
    const fetch = mockFetch('https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1');
    const media = await whatsAppClient.downloadMedia({ mediaId: '555', accessToken: 'TOKEN' });
    expect(media).toMatchObject({ mimeType: 'image/jpeg', size: 3 });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(String(fetch.mock.calls[1][0])).toContain('lookaside.fbsbx.com');
  });

  it.each(['https://evil.example.com/x', 'http://lookaside.fbsbx.com/x', 'https://fbsbx.com.evil.io/x'])(
    'never sends the token to %s',
    async (mediaUrl) => {
      const fetch = mockFetch(mediaUrl);
      await expect(whatsAppClient.downloadMedia({ mediaId: '555', accessToken: 'TOKEN' })).rejects.toThrow('unexpected host');
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );
});
