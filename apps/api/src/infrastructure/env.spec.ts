import { parseOrigins } from './env';

describe('parseOrigins', () => {
  it('쉼표로 여러 Origin, 공백·끝 슬래시·경로 정리', () => {
    expect(parseOrigins('https://home.tail1234.ts.net/, http://localhost:8080 ')).toEqual([
      'https://home.tail1234.ts.net',
      'http://localhost:8080',
    ]);
    expect(parseOrigins('http://localhost:3000/app')).toEqual(['http://localhost:3000']);
  });

  it('잘못된 항목이 하나라도 있으면 빈 배열 (서버가 시작하지 않게)', () => {
    expect(parseOrigins('')).toEqual([]);
    expect(parseOrigins('https://ok.example, not a url')).toEqual([]);
    expect(parseOrigins('ftp://files.example')).toEqual([]);
    expect(parseOrigins('javascript:alert(1)')).toEqual([]);
  });
});
