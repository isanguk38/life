import { Counter, Histogram, labelKey, normalizePath, renderPrometheus } from './metrics-format';

describe('metrics format', () => {
  it('라벨은 이름순, 따옴표·줄바꿈 이스케이프', () => {
    expect(labelKey({ route: '/a', method: 'GET' })).toBe('{method="GET",route="/a"}');
    expect(labelKey({ x: 'a"b\nc\\' })).toBe('{x="a\\"b\\nc\\\\"}');
    expect(labelKey({})).toBe('');
  });

  it('카운터·히스토그램 누적과 텍스트 형식', () => {
    const c = new Counter();
    c.inc({ status: '200' });
    c.inc({ status: '200' });
    c.inc({ status: '500' });
    const h = new Histogram([0.1, 1]);
    h.observe({ route: '/x' }, 0.05);
    h.observe({ route: '/x' }, 0.5);
    h.observe({ route: '/x' }, 3);
    const text = renderPrometheus([
      { name: 'req_total', help: '요청 수', type: 'counter', samples: c.samples() },
      { name: 'dur_seconds', help: '시간', type: 'histogram', samples: h.samples() },
      { name: 'up', help: 'x', type: 'gauge', samples: [{ labels: {}, value: Number.NaN }] },
    ]);
    expect(text).toContain('# TYPE req_total counter\nreq_total{status="200"} 2\nreq_total{status="500"} 1');
    expect(text).toContain('dur_seconds_bucket{le="0.1",route="/x"} 1');
    expect(text).toContain('dur_seconds_bucket{le="1",route="/x"} 2');
    expect(text).toContain('dur_seconds_bucket{le="+Inf",route="/x"} 3');
    expect(text).toContain('dur_seconds_sum{route="/x"} 3.55');
    expect(text).toContain('dur_seconds_count{route="/x"} 3');
    expect(text).toContain('up 0');
    expect(text.endsWith('\n')).toBe(true);
  });

  it('경로의 id는 :id로', () => {
    expect(normalizePath('/api/v1/workspaces/18165a89-3232-4c1e-9535-e5d3e51b5029/items/12?x=1')).toBe('/api/v1/workspaces/:id/items/:id');
  });
});
