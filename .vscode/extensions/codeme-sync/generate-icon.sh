#!/bin/bash

# Generate PNG icon from SVG using ImageMagick or Cairo
# Install with: brew install imagemagick (macOS) or apt-get install imagemagick (Linux)

if command -v convert &> /dev/null; then
    # Using ImageMagick
    convert -background none -size 128x128 icon.svg icon.png
    echo "✓ Icon generated with ImageMagick: icon.png"
elif command -v rsvg-convert &> /dev/null; then
    # Using rsvg-convert (librsvg)
    rsvg-convert -w 128 -h 128 icon.svg -o icon.png
    echo "✓ Icon generated with rsvg-convert: icon.png"
else
    echo "⚠ No SVG converter found. Please install:"
    echo "  macOS: brew install imagemagick"
    echo "  Linux: apt-get install imagemagick"
    echo ""
    echo "Or manually convert icon.svg to icon.png (128x128) using an online tool:"
    echo "  https://cloudconvert.com/svg-to-png"
    exit 1
fi
