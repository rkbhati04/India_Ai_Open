create table if not exists restaurants (id text primary key, data jsonb not null);
create table if not exists dishes (id text primary key, restaurant_id text not null references restaurants, data jsonb not null);
create table if not exists users (id text primary key, email text unique, password_hash text, profile jsonb not null);
create table if not exists api_tokens (token_hash text primary key, user_id text not null references users, expires_at timestamptz not null);
create table if not exists carts (user_id text primary key references users, data jsonb not null);
create table if not exists order_confirmations (id text primary key, user_id text not null references users, data jsonb not null);
create table if not exists orders (id text primary key, user_id text not null references users, data jsonb not null);
