FROM python:3.12-slim
WORKDIR /app
COPY app.py bambuddy.py thingiverse.py ./
COPY static ./static
USER 10001:10001
CMD ["python", "-u", "app.py"]
