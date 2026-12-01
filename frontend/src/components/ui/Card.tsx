import React from 'react';

export const Card: React.FC<
  React.HTMLAttributes<HTMLElement> & {as?: 'article' | 'section' | 'div'; border?: string}
> = ({as: Tag = 'section', border = 'border-slate-200', className = '', ...rest}) => (
  <Tag className={`rounded-xl border ${border} bg-white p-5 ${className}`} {...rest} />
);
