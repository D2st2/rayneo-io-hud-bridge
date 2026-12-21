import 'package:flutter_test/flutter_test.dart';
import 'package:rayneo_hud_desktop/models.dart';

void main() {
  test('Lyric index lookup and formatting', () {
    const lines = [
      LyricLine(timeMs: 1000, text: 'Line 1'),
      LyricLine(timeMs: 5000, text: 'Line 2'),
    ];
    expect(findActiveLyricIndex(lines, 500), 0);
    expect(findActiveLyricIndex(lines, 5100), 1);
    expect(fmtMs(65000), '01:05');
    expect(fmtTok(124500), '124.5K');
  });
}
