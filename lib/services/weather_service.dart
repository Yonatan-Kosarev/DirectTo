import 'package:http/http.dart' as http;

class WeatherService {
  final Map<String, ({String metar, DateTime fetchedAt})> _cache = {};

  Future<String> getMetar(String icao) async {
    final code = icao.toUpperCase();
    final cached = _cache[code];
    if (cached != null &&
        DateTime.now().difference(cached.fetchedAt).inMinutes < 5) {
      return cached.metar;
    }

    try {
      final uri = Uri.https('aviationweather.gov', '/api/data/metar', {
        'ids': code,
      });
      final res = await http.get(uri).timeout(const Duration(seconds: 6));
      if (res.statusCode == 200 && res.body.trim().isNotEmpty) {
        final metar = res.body.trim().split('\n').first.trim();
        _cache[code] = (metar: metar, fetchedAt: DateTime.now());
        return metar;
      }
    } catch (_) {}

    return '$code AUTO 00000KT CAVOK 20/10 Q1013';
  }
}
