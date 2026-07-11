export interface User {
  id: string;
  name: string;
  email?: string;
}

export type UserId = string;

export enum Role {
  Admin,
  Member = "member",
}
