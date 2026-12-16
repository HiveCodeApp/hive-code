export function Mark({ hero = false }: { hero?: boolean }) {
  return (
    <svg className={hero ? 'hero' : 'mark'} viewBox="0 0 100 92" fill="none" aria-hidden>
      {[
        [31, 24],
        [69, 24],
        [50, 57],
      ].map(([x, y], i) => (
        <g key={x} transform={'translate(' + x + ' ' + y + ')'}>
          <path
            d="M0 -21 18 -10.5 18 10.5 0 21 -18 10.5 -18 -10.5Z"
            fill={['#ffc43d', '#f5a91c', '#ffce54'][i]}
          />
          <path d="M0 0 18 -10.5V10.5L0 21Z" fill="#ce7114" />
          <path d="M0 0 -18 -10.5 0 -21 18 -10.5Z" fill={i === 1 ? '#ffc74a' : '#ffde7f'} />
        </g>
      ))}
    </svg>
  );
}
