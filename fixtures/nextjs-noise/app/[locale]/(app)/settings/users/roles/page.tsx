type Role = { id: string; name: string };

export default async function RolesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const roles = await fetchRoles<Role>(locale);
  const render = <T extends { name: string },>(item: T) => <li key={item.name}>{item.name}</li>;
  return <ul>{roles.map(render)}</ul>;
}

async function fetchRoles<T>(locale: string): Promise<T[]> {
  return [] satisfies T[] as T[];
}
