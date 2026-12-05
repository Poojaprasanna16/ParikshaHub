import type { ThemeConfig } from 'antd';

/** Ant Design tokens taken from theme.css, so the colours are defined once. */
export function antdTheme(): ThemeConfig {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim() || undefined;
  return {
    token: {
      colorPrimary: v('--color-primary'),
      colorSuccess: v('--color-success'),
      colorWarning: v('--color-warning'),
      colorError: v('--color-danger'),
      colorText: v('--color-text'),
      colorBorderSecondary: v('--color-border'),
      fontFamily: v('--font'),
      borderRadius: 8,
    },
    components: {
      Menu: {
        darkItemBg: 'transparent',
        darkItemSelectedBg: v('--color-primary'),
      },
      Table: { headerBg: v('--color-bg') },
    },
  };
}
