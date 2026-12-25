#!/usr/bin/env python3
"""Convenience entrypoint for the Amazon jewellery image processor CLI."""

from __future__ import annotations

import sys

from jewellery_prep.cli import main

if __name__ == "__main__":
    sys.exit(main())
