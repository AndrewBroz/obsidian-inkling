# Cursor

Each section is one shape. The e2e spec puts each in a note of its own and moves the cursor through it.

## highlight-comment-metadata

A {==highlighted phrase==}{>>CZC: is this right?<<}{author=CZC time=1796100000} in a sentence.

## highlight-metadata-comment

A {==phrase==}{author=CZC time=1796100000}{>>note<<} here.

## adjacent-comments

Two {==adjacent==}{>>one<<}{>>two<<} comments and {==another==}{>>three<<}.

## suggestions

A {~~old~>new~~}{author=CZC time=1796100000} substitution, {++added++} and {--removed--}.

## trailing-space-highlight

A {==trailing ==}{>>note<<} here.

## leading-space-highlight

A {== spaced phrase==}{author=CZC time=1796100000}{>>note<<} here.

## leading-space-substitution

A {~~ old~>new~~}{author=CZC time=1796100000} here.

## blank-line-highlight

Multi {==line one

line two==}{>>spans a blank line<<} end.
