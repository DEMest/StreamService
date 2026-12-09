import * as fs from 'fs';
import { ThumbnailService } from './thumbnail.service';

describe('ThumbnailService.getSnapshot', () => {
  it('разделяет захват между параллельными запросами при промахе и после TTL', async () => {
    const service = new ThumbnailService();
    const exists = jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    const frame = Buffer.from('snapshot');
    const capture = jest.spyOn(service, 'captureFrame').mockResolvedValue(frame);
    const snapshot = () => service.getSnapshot('club/main', 'full', 'club/main:full');
    try {
      await expect(Promise.all([snapshot(), snapshot(), snapshot(), snapshot()]))
        .resolves.toEqual([frame, frame, frame, frame]);
      expect(capture).toHaveBeenCalledTimes(1);

      service.setCache('club/main:full', frame, Date.now() - 31_000);
      capture.mockRejectedValueOnce(new Error('ffmpeg failed'));
      await expect(Promise.all([snapshot(), snapshot()])).resolves.toEqual([null, null]);
      expect(capture).toHaveBeenCalledTimes(2);

      await expect(snapshot()).resolves.toEqual(frame);
      expect(capture).toHaveBeenCalledTimes(3);
    } finally {
      exists.mockRestore();
    }
  });
});
