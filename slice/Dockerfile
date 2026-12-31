FROM python:3.12-slim
RUN pip install --no-cache-dir numpy==2.2.1
WORKDIR /app
COPY pruefen.py bauen.py einstellungen.py slicer.py schild.py dienst.py drucker.json ./
USER 10001:10001
CMD ["python", "-u", "dienst.py"]
