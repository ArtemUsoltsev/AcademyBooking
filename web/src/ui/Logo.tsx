/** Логотип Академії ДТЕК (brand/dtek-academy-logo.png) і назва сервісу. */
import logo from '../assets/dtek-academy-logo.png';

export function LogoMark() {
  return (
    <>
      <img className="ab-logo__img" src={logo} alt="Академія ДТЕК" width={131} height={22} />
      <span className="ab-logo__name">Бронювання аудиторій</span>
    </>
  );
}
