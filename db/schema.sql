create table if not exists restaurants (id text primary key, data jsonb not null);
create table if not exists dishes (id text primary key, restaurant_id text not null references restaurants, data jsonb not null);
create table if not exists users (id text primary key, email text unique, password_hash text, profile jsonb not null);
create table if not exists api_tokens (token_hash text primary key, user_id text not null references users, expires_at timestamptz not null);
create table if not exists carts (user_id text primary key references users, data jsonb not null);
create table if not exists order_confirmations (id text primary key, user_id text not null references users, data jsonb not null);
create table if not exists orders (id text primary key, user_id text not null references users, data jsonb not null);

-- Conversation persistence
create table if not exists conversations (
  id uuid primary key,
  user_id text not null references users(id) on delete cascade,
  title text not null,
  messages jsonb not null default '[]'::jsonb check (jsonb_typeof(messages) = 'array'),
  state jsonb not null default '{}'::jsonb check (jsonb_typeof(state) = 'object'),
  version integer not null default 0 check (version >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists conversations_recent_idx on conversations(user_id, updated_at desc, id);

-- Group orders (shared cart link; host imports items into normal cart for checkout)
create table if not exists group_carts (
  code text primary key,
  host_user_id text not null references users(id) on delete cascade,
  restaurant_id text,
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  closed boolean not null default false,
  expires_at timestamptz not null
);
