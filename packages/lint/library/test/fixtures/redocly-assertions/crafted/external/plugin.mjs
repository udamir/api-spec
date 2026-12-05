export default function plugin() {
  return {
    id: 'local',
    assertions: {
      twice: (value, options, ctx) => [
        { location: ctx.baseLocation },
        { message: 'second', location: ctx.baseLocation },
        { message: 'nowhere' },
      ],
    },
  };
}
